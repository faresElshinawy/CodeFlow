// A small invented Laravel shop with middleware, policies, mails, notifications and commands.
const files = {}, put = (name, body) => { const parts = name.split('\\'); files[`app/${name.replace(/\\/g, '/')}.php`] = `<?php\nnamespace App\\${parts.slice(0, -1).join('\\')};\n${body}\n`; };
files['composer.json'] = '{}';
files['routes/api.php'] = `<?php
use App\\Http\\Controllers\\OrderController;
use Illuminate\\Support\\Facades\\Route;
Route::middleware(['shop', 'auth:sanctum'])->prefix('orders')->group(function () {
    Route::post('/', [OrderController::class, 'store'])->middleware([\\App\\Http\\Middleware\\CheckStock::class . ':strict', 'throttle:5']);
    Route::get('/', [OrderController::class, 'index'])->withoutMiddleware('shop');
    Route::delete('/{order}', [OrderController::class, 'destroy'])->can('delete', \\App\\Models\\Order::class);
});
`;
files['bootstrap/app.php'] = `<?php
return \\Illuminate\\Foundation\\Application::configure()->withMiddleware(function (\\Illuminate\\Foundation\\Configuration\\Middleware $middleware) {
    $middleware->alias(['shop' => \\App\\Http\\Middleware\\CheckShop::class]);
    $middleware->appendToGroup('api', \\App\\Http\\Middleware\\SetLanguage::class);
    $middleware->api(prepend: [\\App\\Http\\Middleware\\CountRequests::class]);
});
`;
for (const name of ['CheckShop', 'CheckStock', 'SetLanguage', 'CountRequests', 'Ledger']) put(`Http\\Middleware\\${name}`, `class ${name} { public function handle($request, $next) { return $next($request); } }`);
put('Http\\Controllers\\OrderController', `class OrderController {
    public function __construct() { $this->middleware(\\App\\Http\\Middleware\\Ledger::class)->only('store'); }
    public function store(\\App\\Models\\Order $order, \\App\\Models\\Customer $customer) {
        $this->authorize('mark-paid', $order);
        $customer->notify(new \\App\\Notifications\\OrderPlaced($order));
        \\Illuminate\\Support\\Facades\\Mail::to('a')->send(new \\App\\Mail\\Receipt());
        \\Illuminate\\Support\\Facades\\Artisan::call('orders:clean --all');
        \\Illuminate\\Support\\Facades\\Gate::allows('see-reports');
    }
    public function index() { return []; }
    public function destroy(\\App\\Models\\Order $order) {}
}`);
put('Models\\Order', 'class Order extends \\Illuminate\\Database\\Eloquent\\Model {}');
put('Models\\Customer', 'class Customer extends \\Illuminate\\Database\\Eloquent\\Model {}');
put('Policies\\OrderPolicy', 'class OrderPolicy { public function markPaid($user, $order) { return true; } public function delete($user) { return true; } }');
put('Services\\PricePolicy', 'class PricePolicy { public function round($n) { return $n; } }'); // no policy of Laravel
put('Support\\Reports', 'class Reports { public function see($user) { return true; } }');
put('Providers\\AppServiceProvider', `class AppServiceProvider { public function boot() { \\Illuminate\\Support\\Facades\\Gate::define('see-reports', [\\App\\Support\\Reports::class, 'see']); } }`);
put('Notifications\\OrderPlaced', 'class OrderPlaced extends \\Illuminate\\Notifications\\Notification implements \\Illuminate\\Contracts\\Queue\\ShouldQueue {\n    public function __construct($order) {}\n    public function via($to) { return ["mail"]; }\n    public function toMail($to) { return "hello"; }\n}');
put('Mail\\Receipt', 'class Receipt extends \\Illuminate\\Mail\\Mailable { public function content() { return 1; } }');
put('Console\\Commands\\CleanOrders', `class CleanOrders extends \\Illuminate\\Console\\Command { protected $signature = 'orders:clean {--all}'; public function handle(\\App\\Services\\PricePolicy $prices) { $prices->round(1); } }`);
put('Console\\Commands\\SendReport', `class SendReport extends \\Illuminate\\Console\\Command { const NAME = 'reports:send'; protected $signature = self::NAME . ' {day}'; public function handle() {} }`);
put('Jobs\\CloseDay', 'class CloseDay implements \\Illuminate\\Contracts\\Queue\\ShouldQueue { public function handle() {} }');
files['routes/console.php'] = `<?php
use Illuminate\\Support\\Facades\\Schedule;
Schedule::command('orders:clean --all')->withoutOverlapping()->dailyAt('10:00');
Schedule::command(\\App\\Console\\Commands\\SendReport::NAME)->everyFiveMinutes()->onOneServer();
Schedule::command('model:prune')->daily();
Schedule::job(new \\App\\Jobs\\CloseDay())->weeklyOn(1, '8:00');
`;

module.exports = { laravel: files };
