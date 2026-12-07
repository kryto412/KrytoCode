// @-mention symbol index: regex languages (TS/JS/Python) and tree-sitter ones (Go/Rust/Java/C#). Offline.
// Run: npx tsc -p tsconfig.electron.json && node test/symbols.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SymbolIndexer } from '../dist-electron/electron/backend/symbols.js';

const dir = mkdtempSync(path.join(tmpdir(), 'kc-symbols-'));
const write = (rel, text) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), text);
};

write('web/app.tsx', 'export function Button() {\n  return null;\n}\ninterface Props {\n  a: string;\n}\n');
write('py/tool.py', 'class Tool:\n    def run(self):\n        pass\n\ndef _helper():\n    return 1\n');
write('go/server.go', `package main

// Server handles requests.
type Server struct {
	port int
}

type Handler interface {
	Serve() error
}

func (s *Server) Start() error {
	inner := func() {}
	inner()
	return nil
}

func helper() {}
`);
write('rs/lib.rs', `/// A point.
#[derive(Debug)]
pub struct Point {
    x: i32,
}

enum Color { Red, Green }

pub trait Shape {
    fn area(&self) -> f64;
}

impl Point {
    pub fn new(x: i32) -> Self {
        fn local() {}
        Point { x }
    }
}

mod util {
    pub fn clamp(v: i32) -> i32 { v }
}
`);
write('java/App.java', `package app;

public class App {
    private int count;

    public App() {}

    @Override
    public String toString() {
        return "App";
    }

    void tick() {}

    interface Listener {
        void on();
    }
}

enum Mode { A, B }
`);
write('cs/Program.cs', `namespace Demo
{
    public record Person(string Name);

    public class Program
    {
        /// <summary>Entry.</summary>
        public static void Main(string[] args)
        {
            void Local() {}
        }

        private int Count() => 1;
    }

    internal interface IRepo { }

    public struct Vec { public int X; }
}
`);
write('node_modules/dep/index.go', 'package dep\nfunc Hidden() {}\n');
write('target/debug/gen.rs', 'pub fn hidden() {}\n');

const indexer = new SymbolIndexer();
const list = await indexer.index(dir);
const find = (file, name) => list.find((s) => s.file === file && s.name === name);
const names = (file) => list.filter((s) => s.file === file).map((s) => `${s.kind}:${s.name}${s.exported ? '+' : ''}`);

// Existing languages still work.
assert.deepEqual(names('web/app.tsx'), ['component:Button+', 'type:Props']);
assert.deepEqual(names('py/tool.py'), ['class:Tool+', 'function:run', 'function:_helper']);

// Go: struct is a class, interface a type, methods included, closures skipped, exported = capitalized.
assert.deepEqual(names('go/server.go'), ['class:Server+', 'type:Handler+', 'function:Start+', 'function:helper']);
const server = find('go/server.go', 'Server');
assert.equal(server.startLine, 3, 'doc comment above the type is part of the block');
assert.equal(server.endLine, 6);
assert.deepEqual([find('go/server.go', 'Start').startLine, find('go/server.go', 'Start').endLine], [12, 16]);

// Rust: pub = exported, impl methods and mod contents found, nested fn skipped.
assert.deepEqual(names('rs/lib.rs'), ['class:Point+', 'type:Color', 'type:Shape+', 'function:area', 'function:new+', 'function:clamp+']);
assert.equal(find('rs/lib.rs', 'Point').startLine, 1, 'doc comment and #[derive] are included');

// Java: classes, constructors, methods, nested interface, enum; annotations included.
assert.deepEqual(names('java/App.java'), ['class:App+', 'function:App+', 'function:toString+', 'function:tick', 'type:Listener', 'function:on', 'type:Mode']);
assert.equal(find('java/App.java', 'toString').startLine, 8, '@Override is part of the block');

// C#: inside a namespace; local functions inside a body are skipped.
assert.deepEqual(names('cs/Program.cs'), ['class:Person+', 'class:Program+', 'function:Main+', 'function:Count', 'type:IRepo', 'class:Vec+']);
assert.equal(find('cs/Program.cs', 'Main').startLine, 7, 'XML doc comment is part of the block');
const main = indexer.read(dir, 'cs/Program.cs', find('cs/Program.cs', 'Main').startLine, find('cs/Program.cs', 'Main').endLine);
assert.match(main.text, /static void Main[\s\S]*void Local/);

// Ignored folders.
assert.ok(!list.some((s) => s.file.startsWith('node_modules/') || s.file.startsWith('target/')), 'node_modules and target are skipped');

// Cached by mtime, and edits are picked up.
assert.deepEqual(await indexer.index(dir), list);
write('go/server.go', 'package main\nfunc Renamed() {}\n');
const after = await indexer.index(dir);
assert.deepEqual(after.filter((s) => s.file === 'go/server.go').map((s) => s.name), ['Renamed']);

// Broken source still parses without throwing.
write('rs/broken.rs', 'pub fn ok() {}\nfn broken( {\n');
const withBroken = await indexer.index(dir);
assert.ok(withBroken.some((s) => s.file === 'rs/broken.rs' && s.name === 'ok'));

console.log(`symbols: ${list.length} symbols across ${new Set(list.map((s) => s.file)).size} files, all checks passed`);
