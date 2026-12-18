import { readFile, readdir } from 'node:fs/promises'
import { extname, join, posix } from 'node:path'
import type { ExternalPackage, ModuleEdge, ModuleEvidence, ModuleGraph, ModuleInfo, UnsupportedLanguage } from '@raswar/shared'
import { listTreeFiles } from './gitBacked'

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'vendor', '.venv', 'venv', '__pycache__', 'target', 'coverage', '.next', 'out', '.git'])
const JS_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])
const TS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']

const UNSUPPORTED_LANG: Record<string, string> = {
  '.rb': 'Ruby',
  '.go': 'Go',
  '.rs': 'Rust',
  '.php': 'PHP',
  '.c': 'C',
  '.h': 'C',
  '.cpp': 'C++',
  '.cc': 'C++',
  '.hpp': 'C++',
  '.cs': 'C#',
  '.kt': 'Kotlin',
  '.scala': 'Scala',
  '.swift': 'Swift',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.lua': 'Lua',
  '.dart': 'Dart',
}

interface SourceFile {
  path: string
  ext: string
}

interface CruiseDependency {
  module?: string
}

interface CruiseModule {
  source: string
  dependencies?: CruiseDependency[]
}

interface AliasRule {
  prefix: string
  target: string
  dir: string
}

interface ImportUse {
  from: string
  spec: string
  file: string
  line: number
}

async function walk(root: string): Promise<SourceFile[]> {
  const out: SourceFile[] = []
  const stack = ['']
  while (stack.length > 0) {
    const rel = stack.pop() ?? ''
    const entries = await readdir(join(root, rel), { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const child = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(child)
      } else if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase()
        if (ext) out.push({ path: child, ext })
      }
    }
  }
  return out
}

function moduleKey(path: string, depth: number): string {
  const segments = path.split('/')
  if ((segments[0] === 'packages' || segments[0] === 'apps') && segments.length > 1) return segments.slice(0, 2).join('/')
  return segments.slice(0, Math.min(depth, Math.max(1, segments.length - 1))).join('/')
}

function stripJsonComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

function readAliases(files: SourceFile[], contents: Map<string, string>): AliasRule[] {
  const rules: AliasRule[] = []
  for (const file of files) {
    if (!/tsconfig(\.[\w-]+)?\.json$|jsconfig\.json$/.test(file.path)) continue
    const text = contents.get(file.path)
    if (!text) continue
    try {
      const parsed = JSON.parse(stripJsonComments(text)) as {
        compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> }
      }
      const paths = parsed.compilerOptions?.paths
      if (!paths) continue
      const dir = posix.dirname(file.path) === '.' ? '' : posix.dirname(file.path)
      const baseUrl = parsed.compilerOptions?.baseUrl ?? '.'
      for (const [pattern, targets] of Object.entries(paths)) {
        const target = targets[0]
        if (!target) continue
        rules.push({ prefix: pattern.replace('*', ''), target, dir: posix.join(dir, baseUrl) })
      }
    } catch {
      // A malformed tsconfig must not break the graph.
    }
  }
  return rules.sort((a, b) => b.prefix.length - a.prefix.length)
}

function resolvePath(base: string, files: Set<string>): string | undefined {
  const clean = posix.normalize(base)
  if (files.has(clean)) return clean
  if (/\.(js|jsx|mjs|cjs)$/.test(clean)) {
    const stem = clean.replace(/\.(js|jsx|mjs|cjs)$/, '')
    for (const ext of TS_EXTS) if (files.has(stem + ext)) return stem + ext
  }
  for (const ext of TS_EXTS) if (files.has(clean + ext)) return clean + ext
  for (const ext of TS_EXTS) if (files.has(`${clean}/index${ext}`)) return `${clean}/index${ext}`
  return undefined
}

function resolveJs(spec: string, from: string, aliases: AliasRule[], files: Set<string>): string | undefined {
  if (spec.startsWith('.')) {
    const candidate = posix.join(posix.dirname(from), spec)
    return resolvePath(candidate, files) ?? resolvePath(posix.join(posix.dirname(from), spec, 'index'), files)
  }
  for (const rule of aliases) {
    if (!spec.startsWith(rule.prefix)) continue
    const rest = spec.slice(rule.prefix.length)
    return resolvePath(posix.join(rule.dir, rule.target.replace('*', rest)), files)
  }
  return undefined
}

function packageName(spec: string): string | undefined {
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('#')) return undefined
  if (spec.startsWith('node:')) return spec
  const segments = spec.split('/')
  return spec.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0]
}

function lineOf(contents: Map<string, string>, file: string, spec: string): number {
  const text = contents.get(file)
  if (!text) return 1
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index]?.includes(spec)) return index + 1
  }
  return 1
}

function regexJsImports(files: SourceFile[], contents: Map<string, string>): ImportUse[] {
  const uses: ImportUse[] = []
  for (const file of files) {
    if (!JS_EXTS.has(file.ext)) continue
    const text = contents.get(file.path)
    if (!text) continue
    const lines = text.split('\n')
    lines.forEach((line, index) => {
      const regex = /(?:from\s+['"]([^'"]+)['"]|require\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s*\(\s*['"]([^'"]+)['"]\s*\))/g
      for (const match of line.matchAll(regex)) {
        const spec = match[1] ?? match[2] ?? match[3]
        if (spec) uses.push({ from: file.path, spec, file: file.path, line: index + 1 })
      }
    })
  }
  return uses
}

async function jsImports(files: SourceFile[], root: string | undefined, aliases: AliasRule[], jsFiles: Set<string>, contents: Map<string, string>): Promise<ImportUse[]> {
  const targets = files.filter((file) => JS_EXTS.has(file.ext)).map((file) => file.path)
  if (targets.length === 0) return []
  if (!root) return regexJsImports(files, contents)
  const uses: ImportUse[] = []
  try {
    const { cruise } = (await import('dependency-cruiser')) as {
      cruise: (targets: string[], options: Record<string, unknown>) => Promise<{ output: string }>
    }
    const result = await cruise(targets, {
      baseDir: root,
      doNotFollow: { path: 'node_modules' },
      outputType: 'json',
      tsPreCompilationDeps: false,
    })
    const parsed = JSON.parse(result.output) as { modules?: CruiseModule[] }
    for (const module of parsed.modules ?? []) {
      const source = module.source.startsWith(root) ? module.source.slice(root.length + 1) : module.source
      if (!jsFiles.has(source)) continue
      for (const dependency of module.dependencies ?? []) {
        const spec = dependency.module
        if (!spec) continue
        uses.push({ from: source, spec, file: source, line: lineOf(contents, source, spec) })
      }
    }
  } catch {
    return regexJsImports(files, contents)
  }
  return uses
}

function pyDotted(path: string): string {
  const base = path.replace(/\.py$/i, '')
  return base.endsWith('/__init__') ? base.slice(0, -'/__init__'.length) : base
}

const PY_SOURCE_ROOTS = new Set(['src', 'lib', 'python', 'source'])

function pyModuleMap(pyFiles: Set<string>): Map<string, string> {
  const map = new Map<string, string>()
  for (const path of pyFiles) {
    const dotted = pyDotted(path)
    const parts = dotted.split('/')
    map.set(dotted, path)
    if (parts.length > 1 && PY_SOURCE_ROOTS.has(parts[0]!)) map.set(parts.slice(1).join('/'), path)
  }
  return map
}

function resolvePy(spec: string, from: string, pyFiles: Set<string>, pyModules: Map<string, string>): string | undefined {
  const relative = /^(\.+)(.*)$/.exec(spec)
  if (relative) {
    const level = relative[1]?.length ?? 1
    const rest = (relative[2] ?? '').split('.').filter(Boolean)
    const parts = posix.dirname(from).split('/').filter(Boolean)
    for (let index = 1; index < level; index += 1) parts.pop()
    const candidate = [...parts, ...rest].join('/')
    return resolvePyPath(candidate, pyFiles)
  }
  const dotted = spec.replace(/\./g, '/')
  return pyModules.get(dotted) ?? resolvePyPath(dotted, pyFiles)
}

function resolvePyPath(candidate: string, pyFiles: Set<string>): string | undefined {
  const clean = posix.normalize(candidate)
  if (pyFiles.has(`${clean}.py`)) return `${clean}.py`
  if (pyFiles.has(`${clean}/__init__.py`)) return `${clean}/__init__.py`
  return undefined
}

function resolveJava(spec: string, packageModules: Map<string, string>): string | undefined {
  const clean = spec.replace(/\.\*$/, '')
  let bestPackage = ''
  let bestModule: string | undefined
  for (const [name, module] of packageModules) {
    if ((clean === name || clean.startsWith(`${name}.`)) && name.length > bestPackage.length) {
      bestPackage = name
      bestModule = module
    }
  }
  return bestModule
}

export async function buildModuleGraphFromFiles(
  files: SourceFile[],
  readText: (path: string) => Promise<string | undefined>,
  cruiseRoot?: string,
): Promise<ModuleGraph> {
  const contents = new Map<string, string>()
  const jsFiles = new Set(files.filter((file) => JS_EXTS.has(file.ext)).map((file) => file.path))
  const pyFiles = new Set(files.filter((file) => file.ext === '.py').map((file) => file.path))
  const pyModules = pyModuleMap(pyFiles)

  for (const file of files) {
    if (!JS_EXTS.has(file.ext) && file.ext !== '.py' && file.ext !== '.java' && !/(tsconfig|jsconfig)[\w.-]*\.json$/.test(file.path)) continue
    try {
      const text = await readText(file.path)
      if (text !== undefined) contents.set(file.path, text)
    } catch {
      // Unreadable files are still listed; they just carry no evidence.
    }
  }

  const aliasRules = readAliases(files, contents)
  const sourceFiles = files.filter((file) => JS_EXTS.has(file.ext) || file.ext === '.py' || file.ext === '.java')
  const topKeys = new Set(sourceFiles.map((file) => moduleKey(file.path, 1)))
  const depth = topKeys.size >= 3 ? 1 : 2
  const moduleOf = new Map<string, string>()
  const moduleFiles = new Map<string, string[]>()
  for (const file of sourceFiles) {
    const key = moduleKey(file.path, depth)
    moduleOf.set(file.path, key)
    const list = moduleFiles.get(key)
    if (list) list.push(file.path)
    else moduleFiles.set(key, [file.path])
  }

  const edges = new Map<string, ModuleEdge>()
  const externals = new Map<string, Set<string>>()

  const addEdge = (from: string, to: string, file: string, line: number, spec: string): void => {
    if (from === to) return
    const key = `${from}\u0000${to}`
    const evidence: ModuleEvidence = { file, line, spec }
    const edge = edges.get(key)
    if (edge) {
      if (!edge.evidence.some((item) => item.file === file && item.line === line && item.spec === spec)) {
        edge.evidence.push(evidence)
        edge.weight += 1
      }
    } else {
      edges.set(key, { from, to, weight: 1, evidence: [evidence] })
    }
  }

  const addExternal = (name: string, module: string): void => {
    const users = externals.get(name)
    if (users) users.add(module)
    else externals.set(name, new Set([module]))
  }

  for (const use of await jsImports(files, cruiseRoot, aliasRules, jsFiles, contents)) {
    const from = moduleOf.get(use.from)
    if (!from) continue
    const target = resolveJs(use.spec, use.from, aliasRules, jsFiles)
    if (target) {
      const to = moduleOf.get(target)
      if (to) addEdge(from, to, use.file, use.line, use.spec)
      continue
    }
    const name = packageName(use.spec)
    if (name) addExternal(name, from)
  }

  for (const file of files) {
    if (file.ext !== '.py') continue
    const from = moduleOf.get(file.path)
    const text = contents.get(file.path)
    if (!from || !text) continue
    text.split('\n').forEach((line, index) => {
      const match = /^\s*(?:from\s+([.\w]+)\s+import|import\s+([\w.]+))/.exec(line)
      const spec = match?.[1] ?? match?.[2]
      if (!spec) return
      const target = resolvePy(spec, file.path, pyFiles, pyModules)
      if (target) {
        const to = moduleOf.get(target)
        if (to) addEdge(from, to, file.path, index + 1, spec)
        return
      }
      if (!spec.startsWith('.')) addExternal(spec.split('.')[0] ?? spec, from)
    })
  }

  const packageModules = new Map<string, string>()
  for (const file of files) {
    if (file.ext !== '.java') continue
    const text = contents.get(file.path)
    const module = moduleOf.get(file.path)
    const match = text ? /^\s*package\s+([\w.]+)\s*;/m.exec(text) : null
    if (text && module && match?.[1]) packageModules.set(match[1], module)
  }

  for (const file of files) {
    if (file.ext !== '.java') continue
    const from = moduleOf.get(file.path)
    const text = contents.get(file.path)
    if (!from || !text) continue
    text.split('\n').forEach((line, index) => {
      const match = /^\s*import\s+(?:static\s+)?([\w.*]+)\s*;/.exec(line)
      const spec = match?.[1]
      if (!spec) return
      const to = resolveJava(spec, packageModules)
      if (to) addEdge(from, to, file.path, index + 1, spec)
      else addExternal(spec.replace(/\.\*$/, ''), from)
    })
  }

  const modules: ModuleInfo[] = [...moduleFiles.entries()].map(([id, list]) => {
    const languages = new Map<string, number>()
    let loc = 0
    for (const path of list) {
      const ext = extname(path).toLowerCase()
      const language = ext === '.ts' || ext === '.tsx' ? 'TypeScript' : ext === '.py' ? 'Python' : ext === '.java' ? 'Java' : 'JavaScript'
      languages.set(language, (languages.get(language) ?? 0) + 1)
      loc += (contents.get(path)?.split('\n').length ?? 1) - 1
    }
    const kind = [...languages.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Unknown'
    return { id, label: id.split('/').at(-1) ?? id, path: id, files: list.sort(), loc: Math.max(0, loc), kind }
  }).sort((a, b) => a.id.localeCompare(b.id))

  const unsupported = new Map<string, number>()
  for (const file of files) {
    const language = UNSUPPORTED_LANG[file.ext]
    if (language) unsupported.set(language, (unsupported.get(language) ?? 0) + 1)
  }

  const externalList: ExternalPackage[] = [...externals.entries()]
    .map(([name, usedBy]) => ({ name, usedBy: [...usedBy].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name))

  const unsupportedList: UnsupportedLanguage[] = [...unsupported.entries()]
    .map(([lang, count]) => ({ lang, files: count }))
    .sort((a, b) => a.lang.localeCompare(b.lang))

  return {
    modules,
    edges: [...edges.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)),
    externals: externalList,
    unsupported: unsupportedList,
  }
}

export async function buildModuleGraph(root: string): Promise<ModuleGraph> {
  const files = await walk(root)
  return buildModuleGraphFromFiles(
    files,
    async (path) => {
      try {
        return await readFile(join(root, path), 'utf8')
      } catch {
        return undefined
      }
    },
    root,
  )
}

/**
 * Build the module graph for a bare/partial clone without checking out files.
 * Contents are intentionally not lazy-fetched per file: in a treeless partial
 * clone each blob fetch is a separate network round trip, so huge repositories
 * get the file/module/unsupported structure without waiting on hundreds of
 * remote fetches.
 */
export async function buildModuleGraphFromGit(dir: string): Promise<ModuleGraph> {
  const files = await listTreeFiles(dir, 'HEAD')
  return buildModuleGraphFromFiles(files, async () => undefined, undefined)
}
