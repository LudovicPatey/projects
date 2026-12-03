// The standard-library modules the packaged engine carries (build-engine.mjs): all of them, with their submodules, except those an
// engine running in the background never needs (graphical interfaces, tests, development tools). Printed by the build's Python.
export const LEFT_OUT = ['tkinter', 'turtle', 'turtledemo', 'idlelib', 'test', 'lib2to3', 'ensurepip', 'venv', 'pydoc_data', 'antigravity', 'this', '__phello__', '_tkinter', '_testcapi', '_testinternalcapi', '_testbuffer', '_testimportmultiple', '_testmultiphase', '_testclinic', '_testsinglephase', '_xxtestfuzz', 'xxsubtype', 'xxlimited', 'xxlimited_35', '_xxsubinterpreters', '_xxinterpchannels'];

export const STDLIB_LIST = `
import importlib.util, os, pkgutil, sys, sysconfig
left = set(${JSON.stringify(LEFT_OUT)})
out = set()
names = getattr(sys, 'stdlib_module_names', None)
if names is None:  # before Python 3.10 (Debian 11, where the Linux build runs): the modules of the standard library's own folders
    lib = sysconfig.get_paths()['stdlib']
    names = set(sys.builtin_module_names) | {m.name for m in pkgutil.iter_modules([lib, os.path.join(lib, 'lib-dynload')])}
for name in sorted(names):
    if name in left or name.startswith('_test') or name.startswith('test_'):
        continue
    try:
        spec = importlib.util.find_spec(name)
    except (ImportError, ValueError):
        continue
    if spec is None:
        continue  # another system's module (winreg, msvcrt, ...)
    out.add(name)
    todo = [(name, list(spec.submodule_search_locations or []))]
    while todo:  # submodules, found on disk without importing them
        prefix, paths = todo.pop()
        for m in pkgutil.iter_modules(paths):
            if m.name in ('test', 'tests', 'idle_test', '__main__') or m.name.startswith('test_'):
                continue
            full = prefix + '.' + m.name
            out.add(full)
            if m.ispkg:
                todo.append((full, [str(getattr(m.module_finder, 'path', '')) + '/' + m.name]))
print('\\n'.join(sorted(out)))
`;
