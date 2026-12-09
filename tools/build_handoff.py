#!/usr/bin/env python3
"""Build and validate the submission with Python's standard library only."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
LAB = ROOT / 'update-lab'
BASE = '90e9534'
DATE = '2026-12-09'
EXCLUDES = ['patches/**', 'evidence/**', 'COMMITS.txt', 'PACK.json']
DIFF = ['git', 'diff', '--binary', BASE, '--', '.'] + [f':(exclude)update-lab/{p}' for p in EXCLUDES]
COMMANDS = [['node', 'test_state.cjs'], ['node', 'test_contrast.cjs'], ['node', '--check', 'update-core.js'], ['node', '--check', 'update.js']]

def run(args, cwd=ROOT):
    return subprocess.check_output(args, cwd=cwd)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def tests(cwd, commands):
    results = []
    for command in commands:
        result = subprocess.run(command, cwd=cwd, capture_output=True)
        results.append((command, result))
        if result.returncode:
            raise RuntimeError(f'{command}: {result.stderr.decode()} {result.stdout.decode()}')
    return results

def check_patch(data):
    headers = [x for x in data.decode().splitlines() if x.startswith('diff --git ')]
    assert headers, 'Empty patch'
    assert not any(any(p in h for p in ['/patches/', '/evidence/', '/COMMITS.txt', '/PACK.json']) for h in headers)
    assert not any(x.startswith('+') and x.lstrip('+').startswith('diff --git ') for x in data.decode().splitlines())
    with tempfile.TemporaryDirectory(prefix='plink-patch-') as name:
        target = Path(name)
        with tarfile.open(fileobj=io.BytesIO(run(['git', 'archive', BASE]))) as tar:
            tar.extractall(target, filter='data')
        patch = target / 'changes.patch'
        patch.write_bytes(data)
        run(['git', 'apply', '--check', '--whitespace=error-all', str(patch)], target)
        run(['git', 'apply', '--whitespace=error-all', str(patch)], target)
        tests(target / 'update-lab', COMMANDS)
        paths = run(['git', 'diff', '--name-only', BASE, '--', '.'] + DIFF[6:]).decode().splitlines()
        for path in paths:
            assert (target / path).read_bytes() == (ROOT / path).read_bytes(), path
    print('PASS: patch applies to clean baseline, files match, tests pass')

def history():
    return ('Ветка: ' + run(['git', 'branch', '--show-current']).decode().strip() + '\n\n' +
            run(['git', 'log', '--oneline']).decode() + '\nBaseline: ' + BASE + '\n' +
            'Patch исключает patches/, evidence/, COMMITS.txt и исходный PACK.json.\n' +
            'Пересборка: python3 tools/build_handoff.py --prepare\n' +
            'После коммита: python3 tools/build_handoff.py --zip\n' +
            'Полная история и точный финальный commit записываются при сборке ZIP.\n')

def prepare():
    results = tests(LAB, COMMANDS)
    logs = LAB / 'evidence/logs'
    for command, result in results:
        name = command[-1].replace('.', '-')
        if '--check' in command:
            name = 'syntax-' + name
        (logs / f'final-{name}.stdout').write_bytes(result.stdout)
        (logs / f'final-{name}.stderr').write_bytes(result.stderr)
    (logs / 'final-commands.json').write_text(json.dumps([
        {'command': ' '.join(cmd), 'cwd': 'update-lab', 'exit_code': result.returncode}
        for cmd, result in results], indent=2) + '\n')
    data = run(DIFF)
    check_patch(data)
    (LAB / 'patches/final.patch').write_bytes(data)
    (LAB / 'COMMITS.txt').write_text(history())
    print(f'PASS: prepared patch ({len(data.splitlines())} lines) and raw final logs')

def build_zip():
    assert not run(['git', 'status', '--porcelain']).strip(), 'Commit the reviewed changes first'
    data = run(DIFF)
    assert data == (LAB / 'patches/final.patch').read_bytes(), 'Run --prepare after source/document changes'
    check_patch(data)
    files = {}
    for p in LAB.rglob('*'):
        if not p.is_file():
            continue
        rel = p.relative_to(LAB)
        if p.name == '.DS_Store' or rel.as_posix() == 'PACK.json':
            continue
        if len(rel.parts) == 1:
            if p.suffix == '.md' or p.name == 'COMMITS.txt':
                dest = rel.as_posix()
            elif p.name.startswith('test_'):
                dest = 'tests/' + p.name
            elif p.name in ['index.html', 'styles.css', 'update.js', 'update-core.js']:
                dest = 'source/' + p.name
            else:
                raise ValueError(f'Unexpected file: {rel}')
        elif rel.parts[0] in ['fixtures', 'expected', 'contracts', 'windows', 'evidence', 'licenses', 'patches']:
            dest = rel.as_posix()
        else:
            raise ValueError(f'Unexpected path: {rel}')
        files[dest] = p.read_bytes()
    files['COMMITS.txt'] = history().encode()
    commands = [['node', 'tests/test_state.cjs'], ['node', 'tests/test_contrast.cjs'], ['node', '--check', 'source/update-core.js'], ['node', '--check', 'source/update.js']]
    manifest = {
        'schema': 'plic.handoff.v1', 'participant': 'Екатерина Галактионова',
        'task': 'UX mock пути обновления Плика', 'date': DATE,
        'environment': {'os': 'macOS 26.3.1', 'architecture': 'arm64', 'cpu': 'Apple M4, 10 cores', 'ram': '16 GB', 'gpu': 'Apple M4 integrated; configuration not_evaluated'},
        'git': {'branch': run(['git', 'branch', '--show-current']).decode().strip(), 'baseline': run(['git', 'rev-parse', BASE]).decode().strip(), 'final_commit': run(['git', 'rev-parse', 'HEAD']).decode().strip()},
        'input_pack': {'expected_sha256': '35c9d39c69525293d63beaf4937c79e6dddb55c67bb2a13583d0e1b02132e1c1', 'observed_sha256': 'not_evaluated', 'note': 'Original ZIP unavailable. Baseline file hashes were checked against PACK.json; see pack-checksums.txt.'},
        'tool_versions': {k: run(v).decode().strip() for k,v in {'node': ['node','--version'], 'git': ['git','--version'], 'python': ['python3','--version']}.items()},
        'dependencies': [], 'dependencies_note': 'No third-party runtime packages; dependency versions and SHA not applicable. File SHA-256 values below.',
        'build_command': 'No build required; open source/index.html locally',
        'test_commands': [' '.join(c) for c in commands],
        'changed_files': run(['git','diff','--name-only',BASE,'HEAD']).decode().splitlines(),
        'results': {'pass': ['state tests including identity-bound resume and rollback failure', 'light/dark CSS token contrast', 'JavaScript syntax', 'patch applies to clean baseline and tests pass', 'unpacked ZIP tests', 'visual review of user-provided original failed-step screenshots in both themes'], 'fail': [], 'not_evaluated': ['native Windows E2E', 'installed Plik r8', 'source ZIP SHA-256', 'five external user sessions', 'full keyboard and browser 200% zoom audit', 'all interactive UI scenarios', 'pixel-exact screenshot evidence after image editing']},
        'limitations': ['Mock only, no real network or installation', 'OneDrive and rollback need native validation', 'Fresh screenshots are generatively edited copies chosen by participant; resized, not pixel-exact evidence. Originals were visually reviewed separately.'],
        'security': {'secrets_included': False, 'user_documents_included': False, 'personal_data': 'Participant attribution required by submission; address bars hidden.', 'production_updater_modified': False},
        'ai_tools': ['Codex', 'OpenAI image editor (redacted screenshot derivatives)'],
        'files_sha256': {name: digest(content) for name,content in sorted(files.items())}
    }
    files['handoff.json'] = (json.dumps(manifest,ensure_ascii=False,indent=2)+'\n').encode()
    with tempfile.TemporaryDirectory(prefix='plink-zip-') as name:
        tmp = Path(name)
        for dest, content in files.items():
            p = tmp / dest
            p.parent.mkdir(parents=True,exist_ok=True)
            p.write_bytes(content)
        tests(tmp,commands)
        for dest, expected in manifest['files_sha256'].items():
            assert digest((tmp/dest).read_bytes()) == expected
        out = ROOT/'handoff'/f'Galaktionova_PLIC_{DATE}.zip'
        out.parent.mkdir(exist_ok=True)
        with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
            z.writestr('evidence/measurements/',b'')
            for dest,content in sorted(files.items()): z.writestr(dest,content)
        with zipfile.ZipFile(out) as z:
            assert z.testzip() is None
            assert 'handoff.json' in z.namelist() and 'source/index.html' in z.namelist()
            assert not any(any(p in name.split('/') for p in ['.git','.venv','node_modules','.DS_Store']) for name in z.namelist())
    print('PASS: ZIP structure, tests, SHA-256 manifest and integrity')
    print(out)
    print('ZIP SHA-256:',digest(out.read_bytes()))

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--prepare',action='store_true')
    group.add_argument('--zip',action='store_true')
    args = parser.parse_args()
    prepare() if args.prepare else build_zip()
