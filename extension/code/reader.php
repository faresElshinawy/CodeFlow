<?php

/**
 * Describes PHP files, one at a time. The files are only parsed, never included or run.
 *
 * Input, one JSON line per file:  {"key": "...", "code": "<?php ..."}
 * Output, one JSON line per file: {"key": "...", "facts": {...}} or {"key": "...", "error": "..."}
 *
 * A value whose class is not known yet is written as a small expression, which linker.js works out:
 *   ["this"]  ["class", X]  ["list", X]  ["item", of]
 *   ["prop", of, name]  ["call", of, name]  ["static", X, name]  ["func", name]  ["any", a, b]
 */

declare(strict_types=1);

error_reporting(E_ALL & ~E_DEPRECATED);

spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'PhpParser\\')) {
        require dirname(__DIR__) . '/lib/php-parser/' . str_replace('\\', '/', $class) . '.php';
    }
});

use PhpParser\Node;
use PhpParser\Node\Expr;
use PhpParser\Node\Stmt;
use PhpParser\NodeFinder;
use PhpParser\NodeTraverser;
use PhpParser\NodeVisitor;
use PhpParser\NodeVisitor\NameResolver;
use PhpParser\NodeVisitorAbstract;

/** Reads names, types and values out of single nodes. */
final class Values
{
    private const MAX_DEPTH = 14;

    public static function name(mixed $node): ?string
    {
        return $node instanceof Node\Identifier || $node instanceof Node\Name ? $node->toString() : null;
    }

    /** The class in X::class or 'App\X'. */
    public static function classIn(mixed $expr): ?string
    {
        if ($expr instanceof Expr\ClassConstFetch && $expr->class instanceof Node\Name && self::name($expr->name) === 'class') {
            return $expr->class->toString();
        }

        return $expr instanceof Node\Scalar\String_ && str_contains($expr->value, '\\') ? ltrim($expr->value, '\\') : null;
    }

    /**
     * The part of a path that is written out: 'a.php', __DIR__.'/a.php', base_path('a.php').
     * module_path('Shop', '/a.php') becomes '~Shop/a.php', and '~/a.php' when the name of the module is not written out.
     */
    public static function path(?Node $node): ?string
    {
        if ($node instanceof Expr\FuncCall && self::name($node->name) === 'module_path') {
            [$module, $path] = [self::argument($node, 0), self::path(self::argument($node, 1))];

            return $path === null ? null : '~' . ($module instanceof Node\Scalar\String_ ? $module->value : '') . '/' . ltrim($path, '/');
        }
        if ($node instanceof Expr\FuncCall && $node->args) {
            $node = self::argument($node, count($node->args) - 1);
        }
        $node = $node instanceof Expr\BinaryOp\Concat ? $node->right : $node;

        return $node instanceof Node\Scalar\String_ && preg_match('/\.(php|inc)$/', $node->value) ? $node->value : null;
    }

    public static function type(?Node $type): ?string
    {
        if ($type instanceof Node\NullableType) {
            return self::type($type->type);
        }

        if ($type instanceof Node\UnionType || $type instanceof Node\IntersectionType) {
            foreach ($type->types as $one) {
                if ($found = self::type($one)) {
                    return $found;
                }
            }

            return null;
        }

        return $type instanceof Node\Name ? $type->toString() : null;
    }

    public static function argument(Node $call, int $index): ?Expr
    {
        $argument = $call->args[$index] ?? null;

        return $argument instanceof Node\Arg ? $argument->value : null;
    }

    /**
     * What a value is, for the linker: ['class', X] an object of X, ['one', X] the name of the class X, ['many', ...] a list of these,
     * ['item', list], ['of', name] an object of a named class, ['any', ...] one of several, and calls and properties of these.
     *
     * @param array<string, array|null> $variables
     */
    public static function describe(?Expr $expr, array $variables, int $depth = 0): ?array
    {
        if ($expr === null || $depth > self::MAX_DEPTH) {
            return null;
        }

        $next = static fn (?Expr $inner): ?array => self::describe($inner, $variables, $depth + 1);

        switch (true) {
            case $expr instanceof Expr\Variable:
                return $expr->name === 'this' ? ['this'] : (is_string($expr->name) ? $variables[$expr->name] ?? null : null);
            case $expr instanceof Expr\Assign:
            case $expr instanceof Expr\Clone_:
                return $next($expr->expr);
            case $expr instanceof Expr\New_:
                return $expr->class instanceof Node\Name ? ['class', $expr->class->toString()] : ($expr->class instanceof Expr ? self::of($next($expr->class)) : null);
            case $expr instanceof Expr\ClassConstFetch:
                $class = self::name($expr->class);
                $name = self::name($expr->name);

                return $class && $name ? ($name === 'class' ? ['one', $class] : ['const', $class, $name]) : null;
            case $expr instanceof Node\Scalar\String_:
                return preg_match('/^\\\\?[A-Z]\w*(\\\\[A-Z]\w*)+$/', $expr->value) ? ['one', ltrim($expr->value, '\\')] : null;
            case $expr instanceof Expr\Array_:
                $items = array_filter(array_map(static fn ($item) => $next($item?->value), $expr->items), static fn (?array $item) => in_array($item[0] ?? null, ['class', 'one', 'const', 'of'], true));

                return $items ? ['many', ...array_values($items)] : null;
            case $expr instanceof Expr\ArrayDimFetch:
                return ($of = $next($expr->var)) ? ['item', $of] : null;
            case $expr instanceof Expr\Ternary:
                return self::either([$next($expr->if ?? $expr->cond), $next($expr->else)]);
            case $expr instanceof Expr\BinaryOp\Coalesce:
                return self::either([$next($expr->left), $next($expr->right)]);
            case $expr instanceof Expr\Match_:
                return self::either(array_map(static fn (Node\MatchArm $arm) => $next($arm->body), $expr->arms));
            case $expr instanceof Expr\PropertyFetch:
            case $expr instanceof Expr\NullsafePropertyFetch:
                $of = $next($expr->var);

                return $of && ($name = self::name($expr->name)) ? ['prop', $of, $name] : null;
            case $expr instanceof Expr\StaticPropertyFetch:
                return self::name($expr->class) && in_array(self::name($expr->class), ['self', 'static'], true) ? ['prop', ['this'], $expr->name->toString()] : null;
            case $expr instanceof Expr\FuncCall:
                $name = self::name($expr->name);
                if (in_array($name, ['app', 'resolve'], true) && $expr->args) {
                    return self::of($next(self::argument($expr, 0)));
                }

                return $name ? ['func', $name] : null;
            case $expr instanceof Expr\StaticCall:
                if ($expr->class instanceof Expr) {
                    return ($of = self::of($next($expr->class))) && ($name = self::name($expr->name)) ? ['call', $of, $name] : null;
                }

                return ($class = self::name($expr->class)) && ($name = self::name($expr->name)) ? ['static', $class, $name] : null;
            case $expr instanceof Expr\MethodCall:
            case $expr instanceof Expr\NullsafeMethodCall:
                $name = self::name($expr->name);
                if (in_array($name, ['make', 'makeWith', 'get'], true) && ($class = self::classIn(self::argument($expr, 0)))) {
                    return ['class', $class]; // app()->make(X::class)
                }
                if (in_array($name, ['make', 'makeWith'], true) && self::isContainer($expr->var) && ($of = self::of($next(self::argument($expr, 0))))) {
                    return $of;
                }
                $of = $next($expr->var);

                return $of && $name ? ['call', $of, $name] : null;
        }

        return null;
    }

    /** An object of the class that a value names. */
    public static function of(?array $name): ?array
    {
        return $name === null ? null : ($name[0] === 'one' ? ['class', $name[1]] : ['of', $name]);
    }

    /** app() or $this->app */
    public static function isContainer(?Node $node): bool
    {
        return $node instanceof Expr\FuncCall ? self::name($node->name) === 'app' : $node instanceof Expr\PropertyFetch && in_array(self::name($node->name), ['app', 'container'], true);
    }

    public static function either(array $options): ?array
    {
        $known = array_values(array_filter($options));

        return count($known) > 1 ? ['any', ...$known] : $known[0] ?? null;
    }
}

/** Collects what one method or function does, in the order in which it runs. */
final class StepCollector extends NodeVisitorAbstract
{
    /** @var list<array> */
    public array $steps = [];

    /** @var list<int> where in the file each step stands */
    public array $places = [];

    /** @var array<string, array|null> */
    private array $variables = [];

    private int $quiet = 0;

    private int $afterCommit = 0;

    /** @param array<Node\Param> $parameters */
    public function __construct(array $parameters)
    {
        $this->addParameters($parameters);
    }

    /** @param array<Node\Param> $parameters */
    private function addParameters(array $parameters): void
    {
        foreach ($parameters as $parameter) {
            if ($parameter->var instanceof Expr\Variable && is_string($parameter->var->name)) {
                $type = Values::type($parameter->type);
                $this->variables[$parameter->var->name] = $type ? ['class', $type] : null;
            }
        }
    }

    public function enterNode(Node $node)
    {
        if ($node instanceof Stmt\ClassLike || $node instanceof Stmt\Function_) {
            return NodeVisitor::DONT_TRAVERSE_CURRENT_AND_CHILDREN; // a class has another $this, a function is read on its own
        }

        if ($node instanceof Expr\Closure || $node instanceof Expr\ArrowFunction) {
            $this->addParameters($node->params);
        } elseif ($node instanceof Stmt\Foreach_ && $node->valueVar instanceof Expr\Variable && is_string($node->valueVar->name)) {
            $list = Values::describe($node->expr, $this->variables);
            $this->variables[$node->valueVar->name] = $list ? ['item', $list] : null;
        } elseif ($node instanceof Stmt\Catch_ && $node->var && is_string($node->var->name)) {
            $this->variables[$node->var->name] = ['class', $node->types[0]->toString()];
        }

        $this->count($node, 1);

        return null;
    }

    private function count(Node $node, int $by): void
    {
        $name = $node instanceof Expr\StaticCall || $node instanceof Expr\MethodCall ? Values::name($node->name) : null;
        $this->quiet += $name === 'withoutEvents' ? $by : 0;
        $this->afterCommit += $name === 'afterCommit' ? $by : 0;
    }

    public function leaveNode(Node $node)
    {
        if ($node instanceof Expr\Assign && $node->var instanceof Expr\Variable && is_string($node->var->name)) {
            $this->variables[$node->var->name] = Values::describe($node->expr, $this->variables);
        } elseif ($node instanceof Expr\Include_ && ($file = Values::path($node->expr))) {
            $this->add($node, ['include', $file, $node->getStartLine()]);
        } elseif ($node instanceof Expr\New_ && $node->class instanceof Node\Name) {
            $this->add($node, ['new', $node->class->toString(), $node->getStartLine()]);
        } elseif ($node instanceof Expr\New_ && $node->class instanceof Expr && ($what = Values::describe($node, $this->variables))) {
            $this->add($node, ['get', $what, $node->getStartLine()]);
        } elseif ($node instanceof Expr\Array_ && count($node->items) === 2 && $node->items[1]?->value instanceof Node\Scalar\String_ && preg_match('/^[a-zA-Z_]\w*$/', $node->items[1]->value->value) && ($what = Values::describe($node->items[0]?->value, $this->variables))) {
            $this->add($node, ['callable', $what[0] === 'one' ? ['class', $what[1]] : $what, $node->items[1]->value->value, $node->getStartLine()]); // [$this, 'one']
        } elseif ($node instanceof Expr\FuncCall && ($name = Values::name($node->name))) {
            if (in_array($name, ['dispatch', 'dispatch_sync', 'event', 'broadcast'], true)) {
                $this->send($node);
            } elseif (in_array($name, ['app', 'resolve'], true) && $node->args) {
                $this->get($node);
            } else {
                $this->add($node, ['func', $name, $node->getStartLine()]);
            }
        } elseif ($node instanceof Expr\StaticCall && ($class = Values::name($node->class)) && ($name = Values::name($node->name))) {
            if (in_array($name, ['dispatch', 'dispatchSync', 'dispatchNow', 'dispatchAfterResponse', 'chain', 'batch'], true) && in_array($class, ['Illuminate\Support\Facades\Bus', 'Illuminate\Support\Facades\Event'], true)) {
                $this->send($node);
            }
            $this->add($node->name, ['static', $class, $name, $node->name->getStartLine(), $this->quiet > 0, $this->afterCommit > 0]);
        } elseif ($node instanceof Expr\StaticCall && $node->class instanceof Expr && ($name = Values::name($node->name))) {
            $this->add($node->name, ['call', Values::of(Values::describe($node->class, $this->variables)), $name, $node->name->getStartLine(), $this->quiet > 0]); // $class::create()
        } elseif (($node instanceof Expr\MethodCall || $node instanceof Expr\NullsafeMethodCall) && ($name = Values::name($node->name))) {
            if (in_array($name, ['through', 'pipe', 'call', 'callOnce'], true) && ($what = Values::describe(Values::argument($node, 0), $this->variables)) && in_array($what[0], ['one', 'many', 'any', 'const', 'prop'], true)) {
                $this->add($node->name, ['run', $what, $name, $node->name->getStartLine()]); // a pipeline or a seeder starts these classes
            } elseif ($name === 'make' && Values::isContainer($node->var)) {
                $this->get($node);
            }
            if (in_array($name, ['dispatch', 'dispatchSync', 'dispatchNow'], true)) {
                $this->send($node);
            }
            $this->add($node->name, ['call', Values::describe($node->var, $this->variables), $name, $node->name->getStartLine(), $this->quiet > 0]);
        }

        $this->count($node, -1);

        return null;
    }

    /** The container hands out an object: app(X::class). */
    private function get(Expr\CallLike $call): void
    {
        if ($what = Values::describe($call, $this->variables)) {
            $this->add($call, ['get', $what, $call->getStartLine()]);
        }
    }

    private function add(Node $at, array $step): void
    {
        $this->steps[] = $step;
        $this->places[] = $at->getStartFilePos();
    }

    /** Jobs and events that are handed over: dispatch(new X), Bus::chain([new X, new Y]). */
    private function send(Expr\CallLike $call): void
    {
        $first = Values::argument($call, 0);
        foreach ($first instanceof Expr\Array_ ? array_map(static fn ($item) => $item?->value, $first->items) : [$first] as $sent) {
            if ($what = Values::describe($sent, $this->variables)) {
                $this->add($call, ['send', $what, $call->getStartLine(), $this->afterCommit > 0]);
            }
        }
    }
}

/**
 * The decisions of a method, in the order of the code. Calls are not repeated here: they are found by their
 * place. All numbers are places in the file, because a whole decision can stand on one line.
 *   ["do", first, last]  ["return", text, first, last]  ["throw", text, first, last]
 *   ["if", text, first, end of the condition, yes, no]  ["loop", text, first, end of the head, inside]
 */
final class Outline
{
    /** Functions that run what they are given at once, so that it reads as if it stood there itself. */
    private const RUNS = ['transaction', 'withoutEvents', 'tap', 'rescue', 'retry', 'block', 'withoutOverlapping'];

    private const LONGEST = 160;

    public function __construct(private readonly string $code)
    {
    }

    /** @param array<Node\Stmt> $statements */
    public function of(array $statements): array
    {
        $found = [];
        foreach ($statements as $statement) {
            foreach ($this->one($statement) as $item) {
                if ($item[0] === 'do' && $found && end($found)[0] === 'do') {
                    $found[count($found) - 1][2] = $item[2];
                } else {
                    $found[] = $item;
                }
            }
        }

        return $found;
    }

    private function one(Node $node): array
    {
        $range = [$node->getStartFilePos(), $node->getEndFilePos()];

        switch (true) {
            case $node instanceof Stmt\If_:
                $else = $node->else ? $this->of($node->else->stmts) : [];
                foreach (array_reverse($node->elseifs) as $next) {
                    $else = [['if', $this->text($next->cond), $next->getStartFilePos(), $next->cond->getEndFilePos(), $this->of($next->stmts), $else]];
                }

                return [['if', $this->text($node->cond), $range[0], $node->cond->getEndFilePos(), $this->of($node->stmts), $else]];
            case $node instanceof Stmt\Foreach_:
                return [['loop', $this->text($node->expr), $range[0], $node->expr->getEndFilePos(), $this->of($node->stmts)]];
            case $node instanceof Stmt\While_ || $node instanceof Stmt\Do_:
                return [['loop', $this->text($node->cond), $node->cond->getStartFilePos(), $node->cond->getEndFilePos(), $this->of($node->stmts)]];
            case $node instanceof Stmt\For_:
                return [['loop', $node->cond ? $this->text($node->cond[0]) : '', $range[0], $node->cond ? $node->cond[0]->getEndFilePos() : $range[0], $this->of($node->stmts)]];
            case $node instanceof Stmt\Switch_:
                $rest = [];
                foreach (array_reverse($node->cases) as $case) {
                    $inside = $this->of($case->stmts);
                    $rest = $case->cond ? [['if', $this->text($node->cond) . ' is ' . $this->text($case->cond), $case->getStartFilePos(), $case->cond->getEndFilePos(), $inside, $rest]] : $inside;
                }

                return $rest;
            case $node instanceof Stmt\TryCatch:
                $found = $this->of($node->stmts);
                foreach ($node->catches as $catch) {
                    $found[] = ['if', 'fails with ' . implode(' or ', array_map(static fn (Node\Name $type) => $type->getLast(), $catch->types)), $catch->getStartFilePos(), $catch->getStartFilePos(), $this->of($catch->stmts), []];
                }

                return [...$found, ...($node->finally ? $this->of($node->finally->stmts) : [])];
            case $node instanceof Stmt\Return_:
                $inside = $node->expr ? $this->inside($node->expr) : null;

                return $inside ? [...$inside, ['do', ...$range]] : [['return', $node->expr ? $this->text($node->expr) : '', ...$range]];
            case $node instanceof Stmt\Expression && $node->expr instanceof Expr\Throw_:
                return [['throw', $this->text($node->expr->expr), ...$range]];
            case $node instanceof Stmt\Expression:
                return [...($this->inside($node->expr) ?? []), ['do', ...$range]];
            case $node instanceof Stmt\Block:
                return $this->of($node->stmts);
            case $node instanceof Stmt\ClassLike || $node instanceof Stmt\Function_ || $node instanceof Stmt\Nop:
                return [];
        }

        return [['do', ...$range]];
    }

    /** What stands in a function that is run at once: DB::transaction(function () { ... }). */
    private function inside(Expr $expr): ?array
    {
        while ($expr instanceof Expr\Assign) {
            $expr = $expr->expr;
        }
        if (!$expr instanceof Expr\CallLike || !isset($expr->name) || !in_array(Values::name($expr->name), self::RUNS, true)) {
            return null;
        }
        foreach ($expr->getRawArgs() as $argument) {
            if ($argument instanceof Node\Arg && $argument->value instanceof Expr\Closure) {
                return $this->of($argument->value->stmts);
            }
        }

        return null;
    }

    private function text(Node $node): string
    {
        $text = trim((string) preg_replace('/\s+/', ' ', substr($this->code, $node->getStartFilePos(), $node->getEndFilePos() - $node->getStartFilePos() + 1)));

        return length_of($text) > self::LONGEST ? shorten_to($text, self::LONGEST) . ' …' : $text;
    }
}

/** php -n has no mbstring: these two count letters and not bytes. */
function length_of(string $text): int
{
    return preg_match_all('/./us', $text) ?: strlen($text);
}

function shorten_to(string $text, int $length): string
{
    return preg_match('/^.{0,' . $length . '}/us', $text, $found) ? $found[0] : substr($text, 0, $length);
}

/** Reads the routes of a file, with the prefix and controller of the groups around them. */
final class RouteReader
{
    private const VERBS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'any', 'match'];

    private const RESOURCE = ['index' => ['GET', ''], 'create' => ['GET', '/create'], 'store' => ['POST', ''], 'show' => ['GET', '/{id}'], 'edit' => ['GET', '/{id}/edit'], 'update' => ['PUT', '/{id}'], 'destroy' => ['DELETE', '/{id}']];

    /** @var list<array> */
    public array $routes = [];

    /** @var array<string, array> */
    public array $includes = [];

    /** @param array<Node> $statements */
    public function read(array $statements, string $prefix = '', ?string $controller = null): void
    {
        foreach ($statements as $statement) {
            if ($statement instanceof Stmt\Expression) {
                $this->expression($statement->expr, $prefix, $controller);
            } elseif (isset($statement->stmts) && !$statement instanceof Stmt\ClassLike) {
                $this->read($statement->stmts, $prefix, $controller);
            }
        }
    }

    public function expression(Expr $expr, string $prefix, ?string $controller): void
    {
        $loads = $expr instanceof Expr\MethodCall && Values::name($expr->name) === 'loadRoutesFrom' ? Values::argument($expr, 0) : null;
        if (($expr instanceof Expr\Include_ || $loads) && ($file = Values::path($loads ?? $expr->expr))) {
            $this->load($file, $prefix, $controller, $expr);

            return;
        }

        $chain = [];
        while ($expr instanceof Expr\MethodCall) {
            array_unshift($chain, $expr);
            $expr = $expr->var;
        }

        if (!$expr instanceof Expr\StaticCall || !in_array(Values::name($expr->class), ['Illuminate\Support\Facades\Route', 'Route'], true)) {
            return;
        }

        foreach ([$expr, ...$chain] as $call) {
            $name = Values::name($call->name);
            if ($name === 'controller') {
                $controller = Values::classIn(Values::argument($call, 0)) ?? $controller;
            } elseif ($name === 'prefix') {
                $prefix = $this->join($prefix, $this->text(Values::argument($call, 0)));
            } elseif ($name === 'group') {
                $this->group($call, $prefix, $controller);
            } elseif (in_array($name, self::VERBS, true)) {
                $this->route($call, $name, $prefix, $controller);
            } elseif (in_array($name, ['resource', 'apiResource'], true)) {
                $this->resource($call, $name, $prefix, $chain);
            }
        }
    }

    private function group(Expr $call, string $prefix, ?string $controller): void
    {
        $first = Values::argument($call, 0);
        if ($first instanceof Expr\Array_) {
            foreach ($first->items as $item) {
                $key = $this->text($item?->key);
                $prefix = $key === 'prefix' ? $this->join($prefix, $this->text($item->value)) : $prefix;
                $controller = $key === 'controller' ? Values::classIn($item->value) : $controller;
            }
        }

        $body = Values::argument($call, count($call->args) - 1);
        if ($body instanceof Expr\Closure) {
            $this->read($body->stmts, $prefix, $controller);
        } elseif ($file = Values::path($body)) {
            $this->load($file, $prefix, $controller, $call);
        }
    }

    /** A provider is read statement by statement, so a line inside a group is met twice. The one with the prefix counts. */
    private function load(string $file, string $prefix, ?string $controller, Expr $at): void
    {
        $id = $at->getStartLine() . ' ' . $file;
        if (!isset($this->includes[$id]) || strlen($prefix) > strlen($this->includes[$id]['prefix'])) {
            $this->includes[$id] = ['file' => $file, 'prefix' => $prefix, 'controller' => $controller, 'line' => $at->getStartLine()];
        }
    }

    private function route(Expr $call, string $verb, string $prefix, ?string $controller): void
    {
        $shift = $verb === 'match' ? 1 : 0;
        $action = Values::argument($call, 1 + $shift);
        $method = null;

        if ($action instanceof Node\Scalar\String_ && str_contains($action->value, '@')) {
            [$controller, $method] = explode('@', $action->value, 2);
        } elseif ($action instanceof Node\Scalar\String_) {
            $method = $action->value;
        } elseif ($action instanceof Expr\Array_) {
            $controller = Values::classIn($action->items[0]?->value ?? null);
            $method = $this->text($action->items[1]?->value ?? null);
        } elseif ($class = Values::classIn($action)) {
            [$controller, $method] = [$class, '__invoke'];
        } else {
            $controller = null; // a closure
        }

        $this->routes[] = ['verb' => strtoupper($verb), 'uri' => $this->join($prefix, $this->text(Values::argument($call, $shift))), 'controller' => $controller, 'method' => $method ?: null, 'line' => $call->getStartLine()];
    }

    /** @param list<Expr> $chain */
    private function resource(Expr $call, string $kind, string $prefix, array $chain): void
    {
        $controller = Values::classIn(Values::argument($call, 1));
        $methods = $kind === 'apiResource' ? array_diff_key(self::RESOURCE, ['create' => 1, 'edit' => 1]) : self::RESOURCE;
        foreach ($chain as $next) {
            $list = Values::argument($next, 0);
            $names = $list instanceof Expr\Array_ ? array_map(fn ($item) => $this->text($item?->value), $list->items) : [$this->text($list)];
            $methods = match (Values::name($next->name)) {
                'only' => array_intersect_key($methods, array_flip($names)),
                'except' => array_diff_key($methods, array_flip($names)),
                default => $methods,
            };
        }

        foreach ($methods as $method => [$verb, $end]) {
            $this->routes[] = ['verb' => $verb, 'uri' => $this->join($prefix, $this->text(Values::argument($call, 0))) . $end, 'controller' => $controller, 'method' => $method, 'line' => $call->getStartLine()];
        }
    }

    private function text(?Node $node): string
    {
        return $node instanceof Node\Scalar\String_ ? $node->value : '';
    }

    private function join(string $prefix, string $end): string
    {
        return trim(trim($prefix, '/') . '/' . trim($end, '/'), '/');
    }
}

final class FileReader
{
    private const RELATIONS = ['belongsTo' => false, 'hasOne' => false, 'morphOne' => false, 'hasOneThrough' => false, 'hasMany' => true, 'morphMany' => true, 'belongsToMany' => true, 'morphToMany' => true, 'morphedByMany' => true, 'hasManyThrough' => true];

    private \PhpParser\Parser $parser;

    private NodeFinder $finder;

    private NameResolver $names;

    private Outline $outline;

    /** @var list<array> of all methods: they are only needed for a flowchart, so they travel and wait as one text */
    private array $outlines = [];

    public function __construct()
    {
        $this->parser = (new \PhpParser\ParserFactory())->createForNewestSupportedVersion();
        $this->finder = new NodeFinder();
    }

    public function read(string $code): array
    {
        $this->names = new NameResolver();
        $this->outline = new Outline($code);
        $this->outlines = [];
        $traverser = new NodeTraverser($this->names);
        $statements = $traverser->traverse($this->parser->parse($code) ?? []);

        $facts = ['classes' => [], 'functions' => [], 'bindings' => [], 'observers' => [], 'listeners' => [], 'routes' => [], 'includes' => [], 'mentions' => []];

        foreach ($this->finder->findInstanceOf($statements, Stmt\ClassLike::class) as $class) {
            if (isset($class->namespacedName)) {
                $facts['classes'][] = $this->classFacts($class, $facts);
            }
        }

        foreach ($this->finder->findInstanceOf($statements, Stmt\Function_::class) as $function) {
            $facts['functions'][] = $this->method($function);
        }

        $this->wiring($statements, $facts);

        foreach ($this->finder->findInstanceOf($statements, Node\Name\FullyQualified::class) as $name) {
            $facts['mentions'][$name->toString()] ??= $name->getStartLine();
        }

        $routes = new RouteReader();
        $routes->read($statements);
        foreach ($this->finder->findInstanceOf($statements, Stmt\ClassLike::class) as $class) { // a provider that loads route files
            $loader = new RouteReader();
            foreach ($this->finder->findInstanceOf([$class], Stmt\Expression::class) as $statement) {
                $loader->expression($statement->expr, '', null);
            }
            $routes->includes += $loader->includes;
        }
        $facts['routes'] = $routes->routes;
        $facts['includes'] = array_values($routes->includes);
        $facts['script'] = $this->script($statements, $code);
        $facts['mentions'] = (object) $facts['mentions'];
        $facts['outlines'] = $this->outlines ? json_encode($this->outlines, JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_SLASHES, 100000) : null;

        return $facts;
    }

    /** Code outside classes and functions, as in a plain PHP page. */
    private function script(array $statements, string $code): ?array
    {
        $inside = [];
        foreach ($statements as $statement) {
            array_push($inside, ...($statement instanceof Stmt\Namespace_ ? $statement->stmts : [$statement]));
        }
        $collector = new StepCollector([]);
        (new NodeTraverser($collector))->traverse($inside);

        return $collector->steps ? ['name' => '(script)', 'line' => 1, 'end' => substr_count(rtrim($code), "\n") + 1, 'takes' => [], 'returns' => null, 'relation' => null, 'steps' => $collector->steps, 'places' => $collector->places, 'outline' => $this->keep($this->outline->of($inside))] : null;
    }

    private function classFacts(Stmt\ClassLike $class, array &$facts): array
    {
        $name = $class->namespacedName->toString();
        $names = static fn (array $list): array => array_map(static fn (Node\Name $one) => $one->toString(), $list);
        $properties = [];
        $traits = [];

        foreach ($class->getTraitUses() as $use) {
            array_push($traits, ...$names($use->traits));
        }

        foreach ($class->getProperties() as $property) {
            $type = Values::type($property->type);
            foreach ($property->props as $one) {
                $properties[$one->name->toString()] = $type ? ['class', $type] : Values::describe($one->default, []);
                if ($one->default instanceof Expr\Array_ && in_array($one->name->toString(), ['listen', 'bindings', 'singletons'], true)) {
                    $this->providerList($one->name->toString(), $one->default, $facts);
                }
            }
        }

        if ($constructor = $class->getMethod('__construct')) {
            $parameters = [];
            foreach ($constructor->params as $parameter) {
                $type = Values::type($parameter->type);
                $parameters[$parameter->var->name] = $type ? ['class', $type] : null;
                if ($parameter->flags) {
                    $properties[$parameter->var->name] = $parameters[$parameter->var->name];
                }
            }
            foreach ($this->finder->findInstanceOf($constructor->stmts ?? [], Expr\Assign::class) as $assign) {
                if ($assign->var instanceof Expr\PropertyFetch && Values::describe($assign->var->var, []) === ['this'] && ($property = Values::name($assign->var->name))) {
                    $properties[$property] ??= Values::describe($assign->expr, $parameters);
                }
            }
        }

        foreach ($class->attrGroups as $group) {
            foreach ($group->attrs as $attribute) {
                if (str_ends_with($attribute->name->toString(), '\ObservedBy')) {
                    $value = $attribute->args[0]->value ?? null;
                    foreach ($value instanceof Expr\Array_ ? array_map(static fn ($item) => $item->value, $value->items) : [$value] as $observer) {
                        $facts['observers'][] = [$name, Values::classIn($observer)];
                    }
                }
            }
        }

        $constants = [];
        foreach ($class->getConstants() as $constant) {
            foreach ($constant->consts as $one) {
                $constants[$one->name->toString()] = Values::describe($one->value, []);
            }
        }

        $extends = $class instanceof Stmt\Interface_ ? $class->extends : ($class instanceof Stmt\Class_ && $class->extends ? [$class->extends] : []);

        return [
            'name' => $name,
            'kind' => match (true) {
                $class instanceof Stmt\Interface_ => 'interface',
                $class instanceof Stmt\Trait_ => 'trait',
                $class instanceof Stmt\Enum_ => 'enum',
                default => 'class',
            },
            'line' => $class->getStartLine(),
            'end' => $class->getEndLine(),
            'parent' => $class instanceof Stmt\Class_ && $class->extends ? $class->extends->toString() : null,
            'interfaces' => $names($class instanceof Stmt\Interface_ ? $extends : $class->implements ?? []),
            'traits' => $traits,
            'abstract' => $class instanceof Stmt\Class_ && $class->isAbstract(),
            'cases' => array_values(array_map(static fn (Stmt\EnumCase $case) => $case->name->toString(), array_filter($class->stmts, static fn (Node $one) => $one instanceof Stmt\EnumCase))),
            'constants' => (object) array_filter($constants),
            'casts' => (object) $this->casts($class),
            'properties' => (object) array_filter($properties),
            'methods' => array_map($this->method(...), $class->getMethods()),
        ];
    }

    /** The classes that a model turns its values into: $casts or casts(). */
    private function casts(Stmt\ClassLike $class): array
    {
        $list = null;
        foreach ($class->getProperties() as $property) {
            foreach ($property->props as $one) {
                $list = $one->name->toString() === 'casts' ? $one->default : $list;
            }
        }
        if ($method = $class->getMethod('casts')) {
            $list = $this->finder->findFirstInstanceOf($method->stmts ?? [], Stmt\Return_::class)?->expr ?? $list;
        }

        $casts = [];
        foreach ($list instanceof Expr\Array_ ? $list->items : [] as $item) {
            if ($item?->key instanceof Node\Scalar\String_ && ($type = Values::classIn($item->value))) {
                $casts[$item->key->value] = $type;
            }
        }

        return $casts;
    }

    private function method(Stmt\ClassMethod|Stmt\Function_ $method): array
    {
        $collector = new StepCollector($method->params);
        (new NodeTraverser($collector))->traverse($method->stmts ?? []);

        $relation = null;
        foreach ($this->finder->findInstanceOf($method->stmts ?? [], Expr\MethodCall::class) as $call) {
            $name = Values::name($call->name);
            if (isset(self::RELATIONS[$name]) && ($class = Values::classIn(Values::argument($call, 0)))) {
                $relation = [$class, self::RELATIONS[$name]];
                break;
            }
        }

        $list = $this->listInComment($method->getDocComment()?->getText() ?? '');
        $returns = Values::type($method->returnType);
        if (!$returns && !$method->returnType) { // no declared type: a method that only returns one thing tells it too
            $found = $this->finder->findInstanceOf($method->stmts ?? [], Stmt\Return_::class);
            $value = Values::either(array_map(static fn (Stmt\Return_ $one) => Values::describe($one->expr, []), $found));
        }

        return [
            'name' => $method->name->toString(),
            'line' => $method->getStartLine(),
            'end' => $method->getEndLine(),
            'takes' => array_values(array_filter(array_map(static fn (Node\Param $parameter) => Values::type($parameter->type), $method->params))),
            'returns' => $list ? ['list', $list] : ($returns ? ['class', $returns] : $value ?? null),
            'relation' => $relation,
            'open' => $method->stmts === null, // of an interface, or abstract: other classes fill it
            'steps' => $collector->steps, 'places' => $collector->places,
            'outline' => $collector->steps ? $this->keep($this->outline->of($method->stmts ?? [])) : null,
        ];
    }

    /** @return int|null the place in $outlines */
    private function keep(array $outline): ?int
    {
        return $outline ? array_push($this->outlines, $outline) - 1 : null;
    }

    /** The X in "@return Collection<int, X>" or "@return X[]". */
    private function listInComment(string $comment): ?string
    {
        if (!preg_match('/@return\s+(?:[\w\\\\|]*<(?:[^<>]*,\s*)?\??([A-Z\\\\][\w\\\\]*)>|([A-Z\\\\][\w\\\\]*)\[\])/', $comment, $found)) {
            return null;
        }

        $name = $found[1] ?: $found[2];

        return $name[0] === '\\' ? substr($name, 1) : $this->names->getNameContext()->getResolvedClassName(new Node\Name($name))->toString();
    }

    /** $listen, $bindings and $singletons of a provider. */
    private function providerList(string $property, Expr\Array_ $list, array &$facts): void
    {
        foreach ($list->items as $item) {
            $key = Values::classIn($item?->key);
            foreach ($item?->value instanceof Expr\Array_ ? $item->value->items : [$item] as $one) {
                if ($key && ($class = Values::classIn($one?->value))) {
                    $facts[$property === 'listen' ? 'listeners' : 'bindings'][] = [$key, $class];
                }
            }
        }
    }

    /** bind(), observe() and Event::listen(), wherever they are written. */
    private function wiring(array $statements, array &$facts): void
    {
        foreach ($this->finder->findInstanceOf($statements, Expr\CallLike::class) as $call) {
            if (!$call instanceof Expr\MethodCall && !$call instanceof Expr\StaticCall) {
                continue;
            }

            $name = Values::name($call->name);
            $first = Values::classIn(Values::argument($call, 0));

            if ($first && in_array($name, ['bind', 'singleton', 'scoped', 'bindIf', 'singletonIf'], true) && ($second = Values::argument($call, 1))) {
                $new = $this->finder->findFirstInstanceOf([$second], Expr\New_::class);
                $made = Values::classIn($second) ?? ($new && $new->class instanceof Node\Name ? $new->class->toString() : null);
                if ($made) {
                    $facts['bindings'][] = [$first, $made];
                }
            } elseif ($first && $name === 'observe' && $call instanceof Expr\StaticCall && ($model = Values::name($call->class))) {
                $facts['observers'][] = [$model, $first];
            } elseif ($first && $name === 'listen' && ($second = Values::argument($call, 1))) {
                $listener = Values::classIn($second instanceof Expr\Array_ ? $second->items[0]?->value : $second);
                if ($listener) {
                    $facts['listeners'][] = [$first, $listener];
                }
            }
        }
    }
}

$reader = new FileReader();

while (($line = fgets(STDIN)) !== false) {
    $file = json_decode($line, true);
    try {
        $answer = ['key' => $file['key'], 'facts' => $reader->read($file['code'])];
    } catch (\Throwable $error) {
        $answer = ['key' => $file['key'], 'error' => $error->getMessage()];
    }
    // A long chain of elseif is nested deeply, so the usual limit of 512 is too low.
    $line = json_encode($answer, JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_SLASHES, 100000);
    fwrite(STDOUT, ($line === false ? json_encode(['key' => $file['key'], 'error' => json_last_error_msg()]) : $line) . "\n");
}
