// The example the design page draws. The shop, its classes and its code are invented.
// Lines of `code` start with "+" (added), "-" (removed) or " " (not changed). See README.md for all fields.
(window.clarimapExamples ??= []).push({
  name: 'Online shop (invented)',
  title: 'Cancel order',
  route: 'PUT /api/orders/{order}/cancel',
  fileCount: 14,
  testCount: 3,
  features: [
    { group: 'OrderController', items: ['Cancel order', 'Place order', 'List orders'] },
    { group: 'RefundController', items: ['Approve refund'] },
  ],
  shared: [
    ['OrderStatus.isFinal()', 9],
    ['Money.format()', 7],
    ['CustomerResource.toArray()', 5],
  ],
  other: ['PruneOldCarts.handle()', 'docs/orders.yaml'],

  cards: {
    route: {
      type: 'route', name: 'api.php:41', method: 'PUT orders/{order}/cancel', file: 'routes/api.php', line: 41,
      code: ` Route::put('/orders/{order}/cancel', [OrderController::class, 'cancel']);`,
    },
    request: {
      type: 'validation', name: 'CancelOrderRequest', method: 'rules()', file: 'app/Http/Requests/CancelOrderRequest.php', line: 14,
      folds: ['rule'], foldName: 'rule',
      code: ` public function rules(): array
 {
     return [
-        'reason' => ['required', 'string'],
+        'reason' => ['required', 'string', 'max:200'],
+        'order'  => [new OrderCanBeCancelled()],
     ];
 }`,
    },
    rule: {
      type: 'validation', name: 'OrderCanBeCancelled', method: 'validate()', file: 'app/Rules/OrderCanBeCancelled.php', line: 11,
      code: `+public function validate(string $attribute, mixed $value, Closure $fail): void
+{
+    if (Order::find($value)?->status->isFinal()) {
+        $fail('This order can no longer be cancelled.');
+    }
+}`,
    },
    controller: {
      type: 'controller', name: 'OrderController', method: 'cancel()', file: 'app/Http/Controllers/OrderController.php', line: 58,
      folds: ['answers'], foldName: 'helper',
      code: ` public function cancel(CancelOrderRequest $request, Order $order): JsonResponse
 {
-    $order = $this->orders->cancel($order);
+    $order = $this->orders->cancel($order->id, $request->string('reason'));
 
     return $this->success(new OrderResource($order));
 }`,
    },
    answers: {
      type: 'service', name: 'ApiAnswers', method: 'success()', file: 'app/Support/ApiAnswers.php', line: 9,
      code: ` public function success(JsonResource $data): JsonResponse
 {
     return response()->json(['success' => true, 'data' => $data]);
 }`,
    },
    service: {
      type: 'service', name: 'OrderService', method: 'cancel()', via: 'OrderServiceContract', file: 'app/Services/OrderService.php', line: 112,
      folds: ['policy', 'status'], foldName: 'class', foldPlural: 'classes', open: true,
      code: `-public function cancel(Order $order): Order
+public function cancel(int $orderId, string $reason): Order
 {
-    $order->update(['status' => OrderStatus::Cancelled]);
-    RefundPayment::dispatch($order, $order->total);
+    return DB::transaction(function () use ($orderId, $reason) {
+        $order = Order::lockForUpdate()->find($orderId);
 
-    return $order;
+        if ($order->status === OrderStatus::Cancelled) { // clicked twice
+            return $order;
+        }
+
+        if ($order->status->isFinal()) {
+            throw new OrderIsFinal($order);
+        }
+
+        $refund = $this->refunds->amountFor($order);
+        $order->update(['status' => OrderStatus::Cancelled, 'cancel_reason' => $reason]);
+        RefundPayment::dispatch($order, $refund)->afterCommit();
+
+        return $order;
+    });
 }`,
    },
    policy: {
      type: 'service', name: 'RefundPolicy', method: 'amountFor()', file: 'app/Services/RefundPolicy.php', line: 20,
      code: `+public function amountFor(Order $order): Money
+{
+    return $order->shipped_at === null
+        ? $order->total
+        : $order->total->minus($order->shipping_fee);
+}`,
    },
    status: {
      type: 'model', name: 'OrderStatus', method: 'isFinal()', file: 'app/Enums/OrderStatus.php', line: 16,
      code: ` public function isFinal(): bool
 {
-    return $this === self::Delivered;
+    return in_array($this, [self::Delivered, self::Returned], true);
 }`,
    },
    model: {
      type: 'model', label: 'Model, saved', name: 'Order', method: 'update()', file: 'app/Models/Order.php', line: 12,
      folds: ['stock', 'history'], foldName: 'observer',
      code: ` class Order extends Model
 {
     protected $casts = ['status' => OrderStatus::class, 'total' => MoneyCast::class];
 }`,
    },
    stock: {
      type: 'observer', name: 'StockObserver', method: 'updated()', file: 'app/Observers/StockObserver.php', line: 18,
      code: ` public function updated(Order $order): void
 {
-    if ($order->status === OrderStatus::Cancelled) {
+    if ($order->wasChanged('status') && $order->status === OrderStatus::Cancelled) {
         $this->stock->release($order);
     }
 }`,
    },
    history: {
      type: 'observer', name: 'HistoryObserver', method: 'updated()', file: 'app/Observers/HistoryObserver.php', line: 13,
      code: ` public function updated(Order $order): void
 {
     $order->history()->create($order->getChanges());
 }`,
    },
    job: {
      type: 'job', label: 'Job, queued after commit', name: 'RefundPayment', method: 'handle()', file: 'app/Jobs/RefundPayment.php', line: 24,
      folds: ['gateway'], foldName: 'service',
      code: ` public function handle(PaymentGateway $gateway): void
 {
     $gateway->refund($this->order->payment_id, $this->amount);
 }`,
    },
    gateway: {
      type: 'service', name: 'PaymentGateway', method: 'refund()', file: 'app/Services/PaymentGateway.php', line: 37,
      code: ` public function refund(string $paymentId, Money $amount): void
 {
     $this->client->post("payments/{$paymentId}/refunds", ['amount' => $amount->cents()]);
 }`,
    },
    response: {
      type: 'response', name: 'OrderResource', method: 'toArray()', file: 'app/Http/Resources/OrderResource.php', line: 10,
      folds: ['customer', 'items'], foldName: 'resource',
      code: ` public function toArray(Request $request): array
 {
     return [
         'id'       => $this->id,
         'status'   => $this->status,
+        'reason'   => $this->cancel_reason,
         'customer' => new CustomerResource($this->customer),
         'items'    => OrderItemResource::collection($this->items),
     ];
 }`,
    },
    customer: {
      type: 'response', name: 'CustomerResource', method: 'toArray()', file: 'app/Http/Resources/CustomerResource.php', line: 9,
      code: ` public function toArray(Request $request): array
 {
     return ['id' => $this->id, 'name' => $this->name];
 }`,
    },
    items: {
      type: 'response', name: 'OrderItemResource', method: 'toArray()', file: 'app/Http/Resources/OrderItemResource.php', line: 9,
      code: ` public function toArray(Request $request): array
 {
     return ['product' => $this->product->name, 'quantity' => $this->quantity];
 }`,
    },
  },

  // Other changed methods of a file, so that ticking one method does not finish the file.
  files: {
    'app/Services/OrderService.php': { others: ['place()', 'recalculate()', 'forCustomer()'], added: 46, removed: 19 },
  },

  columns: [['route', 'request'], ['controller'], ['service'], ['model', 'job', 'response']],
  middle: ['request', 'controller', 'service', 'job'],
  links: [
    { from: 'route', to: 'request', kind: 'handles', at: [['routes/api.php', 41, `[OrderController::class, 'cancel']`]] },
    { from: 'request', to: 'controller', kind: 'handles', at: [['app/Http/Controllers/OrderController.php', 58, 'cancel(CancelOrderRequest $request, Order $order)']] },
    { from: 'controller', to: 'service', kind: 'calls', at: [['app/Http/Controllers/OrderController.php', 60, '$this->orders->cancel(...)'], ['app/Providers/AppServiceProvider.php', 33, 'bind(OrderServiceContract::class, OrderService::class)']] },
    { from: 'service', to: 'model', kind: 'saves', at: [['app/Services/OrderService.php', 126, `$order->update(['status' => ...])`]] },
    { from: 'service', to: 'job', kind: 'queues', at: [['app/Services/OrderService.php', 127, 'RefundPayment::dispatch($order, $refund)']] },
    { from: 'service', to: 'response', kind: 'answers', at: [['app/Http/Controllers/OrderController.php', 62, 'new OrderResource($order)']] },
  ],

  chart: [
    { start: 'PUT orders/{order}/cancel' },
    { card: 'request' },
    { ask: '$order->status === OrderStatus::Cancelled', yes: 'returns $order', card: 'service' },
    { ask: '$order->status->isFinal()', yes: 'throws OrderIsFinal', bad: true, card: 'service' },
    { card: 'policy' },
    { card: 'model' },
    { card: 'job' },
    { end: 'returns OrderResource', card: 'response' },
  ],

  sequence: {
    who: ['route', 'request', 'controller', 'service', 'policy', 'model', 'job'],
    calls: [
      ['route', 'request', 'rules()'],
      ['request', 'controller', 'cancel()'],
      ['controller', 'service', 'cancel()'],
      ['service', 'policy', 'amountFor()'],
      ['policy', 'service', 'Money', 'back'],
      ['service', 'model', 'update()'],
      ['service', 'job', 'after commit', 'queued'],
      ['service', 'controller', 'Order', 'back'],
      ['controller', 'route', 'OrderResource', 'back'],
    ],
  },

  map: {
    columns: [['Controllers', 'Requests and rules'], ['Services'], ['Models and enums', 'Jobs'], ['Observers', 'Resources']],
    middle: ['Controllers', 'Services', 'Models and enums', 'Observers'],
    folders: {
      Controllers: { type: 'controller', cards: ['controller'], more: ['RefundController'] },
      'Requests and rules': { type: 'validation', cards: ['request', 'rule'] },
      Services: { type: 'service', cards: ['service', 'policy'], more: ['CartService'] },
      'Models and enums': { type: 'model', cards: ['status'], more: ['Refund'] },
      Jobs: { type: 'job', cards: ['job'], more: ['PruneOldCarts'] },
      Observers: { type: 'observer', cards: ['stock', 'history'] },
      Resources: { type: 'response', cards: ['response', 'customer'] },
    },
    links: [
      ['Controllers', 'Requests and rules', 3], ['Controllers', 'Services', 6], ['Services', 'Models and enums', 8],
      ['Services', 'Jobs', 2], ['Models and enums', 'Observers', 2], ['Services', 'Resources', 4],
    ],
  },
});
