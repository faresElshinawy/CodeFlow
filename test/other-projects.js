// Two more invented projects: one made of modules, one in plain PHP without classes.
const modules = {
  'composer.json': '{ "autoload": { "psr-4": { "App\\\\": "app/" } } }',
  'routes/api.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::get('health', fn () => 'ok');\n",
  'Modules/Blog/app/Providers/RouteServiceProvider.php': `<?php
namespace Modules\\Blog\\Providers;
use Illuminate\\Support\\Facades\\Route;
class RouteServiceProvider {
    protected string $name = 'Blog';
    public function map() {
        Route::middleware('api')->prefix('api/blog')->group(module_path($this->name, '/routes/api.php'));
        Route::prefix('old')->group(function () { require __DIR__ . '/../../routes/old.php'; });
        $this->loadRoutesFrom(__DIR__ . '/../../routes/web.php');
    }
}`,
  'Modules/Blog/routes/api.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\nuse Modules\\Blog\\Web\\Posts;\nRoute::delete('posts/{post}', [Posts::class, 'destroy']);\n",
  'Modules/Blog/routes/old.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::get('posts', 'Posts@index');\n",
  'Modules/Blog/routes/web.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::get('blog', [\\Modules\\Blog\\Web\\Posts::class, 'show']);\nRoute::get('gone', [\\Modules\\Blog\\Web\\Posts::class, 'gone']);\nRoute::get('package', [\\Modules\\Blog\\Web\\FromPackage::class, 'fromParent']);\n",
  'Modules/Blog/app/Web/Posts.php': '<?php\nnamespace Modules\\Blog\\Web;\nclass Posts { public function destroy() { return new \\Modules\\Blog\\Thing(); } public function index() {} public function show() {} }',
  'Modules/Blog/app/Web/FromPackage.php': '<?php\nnamespace Modules\\Blog\\Web;\nclass FromPackage extends \\Some\\Package\\Controller {}',
  'Modules/Shop/app/Web/Posts.php': '<?php\nnamespace Modules\\Shop\\Web;\nclass Posts { public function index() {} }',
  'Modules/Shop/app/Providers/RouteServiceProvider.php': "<?php\nnamespace Modules\\Shop\\Providers;\nclass RouteServiceProvider { public function map() { \\Illuminate\\Support\\Facades\\Route::prefix('api/shop')->group(module_path('Shop', '/Routes/api.php')); } }",
  'Modules/Shop/Routes/api.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::get('items', [\\Modules\\Shop\\Web\\Posts::class, 'index']);\n",
  'vendor/some/thing.php': '<?php class FromVendor {}',
  'storage/cache.php': '<?php class FromStorage {}',
};

const plain = {
  'index.php': "<?php\nrequire_once __DIR__ . '/lib/db.php';\ninclude 'parts/header.php';\n\n$rows = load_orders(10);\n\nfunction show_row($row) {\n    return clean($row);\n}\n\nforeach ($rows as $row) {\n    echo show_row($row);\n}\n",
  'lib/db.php': "<?php\nfunction load_orders($most) { return array_slice(all_orders(), 0, $most); }\nfunction all_orders() { return []; }\nfunction clean($text) { return htmlspecialchars($text); }\n",
  'parts/header.php': "<?php\necho clean('Orders');\n",
  'config/app.php': "<?php\nreturn ['name' => load_name()];\n",
  'lib/names.inc': '<?php\nfunction load_name() { return "Shop"; }\n',
  'admin/index.php': "<?php\nrequire '../lib/db.php';\nall_orders();\n",
};

module.exports = { modules, plain };
