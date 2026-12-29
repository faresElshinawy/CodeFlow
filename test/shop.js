// An invented shop, before and after a change. Every rule of the linker appears in it once.
const php = (namespace, body) => `<?php\n\nnamespace ${namespace};\n\n${body.trim()}\n`;

const before = {
  'composer.json': '{ "autoload": { "psr-4": { "App\\\\": "app/" } } }',
  'routes/api.php': `<?php
use App\\Http\\Controllers\\OrderController;
use Illuminate\\Support\\Facades\\Route;

Route::prefix('orders')->controller(OrderController::class)->group(function () {
    Route::put('/{order}/cancel', 'cancel');
    Route::get('/', 'index');
    Route::delete('/{order}', 'gone');
});
Route::apiResource('refunds', \\App\\Http\\Controllers\\RefundController::class)->only(['index', 'store']);
`,
  'app/Providers/AppServiceProvider.php': php('App\\Providers', `
class AppServiceProvider {
    protected $listen = [\\App\\Events\\OrderCancelled::class => [\\App\\Listeners\\TellCustomer::class]];
    public function register() { $this->app->bind(\\App\\Contracts\\Orders::class, \\App\\Services\\OrderService::class); }
    public function boot() { \\App\\Models\\Order::observe(\\App\\Observers\\StockObserver::class); }
}`),
  'app/Contracts/Orders.php': php('App\\Contracts', 'interface Orders { public function cancel(int $id): \\App\\Models\\Order; public function prune(): void; }'),
  'app/Http/Controllers/OrderController.php': php('App\\Http\\Controllers', `
use App\\Contracts\\Orders;
use App\\Http\\Requests\\CancelOrder;

class OrderController {
    private Orders $orders;

    public function __construct(Orders $orders)
    {
        $this->orders = $orders;
    }

    public function cancel(CancelOrder $request, int $order)
    {
        return new \\App\\Http\\Resources\\OrderResource($this->orders->cancel($order));
    }

    public function index()
    {
        return $this->orders->prune();
    }
}`),
  'app/Http/Controllers/RefundController.php': php('App\\Http\\Controllers', `
class RefundController {
    public function index() { return []; }
    public function store() { return $this->thing->doSomething()->cancel(1); }
}`),
  'app/Http/Requests/CancelOrder.php': php('App\\Http\\Requests', `
class CancelOrder extends \\Illuminate\\Foundation\\Http\\FormRequest {
    public function rules(): array { return ['reason' => [new \\App\\Rules\\GoodReason()]]; }
}`),
  'app/Rules/GoodReason.php': php('App\\Rules', `
class GoodReason implements \\Illuminate\\Contracts\\Validation\\ValidationRule {
    public function validate(string $attribute, mixed $value, \\Closure $fail): void {}
}`),
  'app/Services/OrderService.php': php('App\\Services', `
use App\\Models\\Order;

class OrderService implements \\App\\Contracts\\Orders {
    use CountsThings;

    public function cancel(int $id): Order
    {
        $order = Order::where('open', true)->lockForUpdate()->find($id);
        $order->update(['status' => 'cancelled']);
        OldMath::half(3);

        return $order;
    }

    public function prune(): void
    {
        Order::where('old', true)->update(['status' => 'pruned']);
        Order::withoutEvents(function () { Order::first()->update(['status' => 'x']); });
    }

    public function closeAll(): void
    {
        $first = $this->locked([1, 2])->first();
        $first->delete();
        foreach ($this->locked([3]) as $order) {
            $order->customer->label();
        }
    }

    /** @return \\Illuminate\\Support\\Collection<int, Order> */
    private function locked(array $ids): \\Illuminate\\Support\\Collection
    {
        return Order::whereKey($ids)->lockForUpdate()->get();
    }

    private function map(): PriceMap
    {
        return app(PriceMap::class);
    }
}`),
  'app/Services/CountsThings.php': php('App\\Services', 'trait CountsThings { public function countIt(): int { return $this->countIt(); } }'),
  'app/Services/OldMath.php': php('App\\Services', 'class OldMath { public static function half(int $n) { return $n / 2; } }'),
  'app/Services/PriceMap.php': php('App\\Services', 'class PriceMap { public function price(\\App\\Models\\Customer $customer) { return 1; } }'),
  'app/Models/Order.php': php('App\\Models', `
class Order extends \\Illuminate\\Database\\Eloquent\\Model {
    public function customer() { return $this->belongsTo(Customer::class); }
}`),
  'app/Models/Customer.php': php('App\\Models', 'class Customer extends \\Illuminate\\Database\\Eloquent\\Model { public function label(): string { return "x"; } }'),
  'app/Observers/StockObserver.php': php('App\\Observers', 'class StockObserver { public function updated($order): void {} }'),
  'app/Events/OrderCancelled.php': php('App\\Events', 'class OrderCancelled {}'),
  'app/Listeners/TellCustomer.php': php('App\\Listeners', 'class TellCustomer { public function handle($event): void {} }'),
  'app/Jobs/RefundPayment.php': php('App\\Jobs', 'class RefundPayment implements \\Illuminate\\Contracts\\Queue\\ShouldQueue { use \\Illuminate\\Foundation\\Bus\\Dispatchable; public function handle(): void {} }'),
  'app/Http/Resources/OrderResource.php': php('App\\Http\\Resources', 'class OrderResource extends \\Illuminate\\Http\\Resources\\Json\\JsonResource { public function toArray($request): array { return []; } }'),
  'app/Names with spaces.php': '<?php\nfunction spaced() { return 1; }\n',
  'tests/Feature/OrderTest.php': '<?php\nclass OrderTest {}\n',
  'docs/orders.yaml': 'orders: 1\n',
};

const service = before['app/Services/OrderService.php'];
const after = {
  'app/Services/OrderService.php': service
    .replace("        OldMath::half(3);\n", `        $this->map()->price($order->customer);
        $order->customer->label();
        \\App\\Jobs\\RefundPayment::dispatch($order)->afterCommit();
        event(new \\App\\Events\\OrderCancelled());
        $this->countIt();
`),
  'app/Services/OldMath.php': null,
  'app/Services/NewThing.php': php('App\\Services', "class NewThing { public function danger() { return '<script>alert(1)</script>'; } }"),
  'app/Names with spaces.php': '<?php\nfunction spaced() { return 2; }\n',
  'tests/Feature/OrderTest.php': '<?php\nclass OrderTest { public $x; }\n',
  'docs/orders.yaml': 'orders: 2\n',
};

module.exports = { before, after };
