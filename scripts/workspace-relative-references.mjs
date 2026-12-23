import { dirname, resolve } from 'node:path'
import ts from 'typescript-6'

const canonical = path =>
  ts.sys.useCaseSensitiveFileNames ? resolve(path) : resolve(path).toLowerCase()

/**
 * Relative imports must land in the files of an actual project reference.
 * A package's source-only config does not own its test support, even when
 * both configs name the same package. Only parse configs reached by an import.
 */
export const referenceChecker = projectDirs => {
  const owned = new Set(projectDirs.map(canonical))
  const projects = new Map()
  const owner = file => {
    for (let dir = dirname(file); ; dir = dirname(dir)) {
      if (owned.has(canonical(dir))) return canonical(dir)
      if (dirname(dir) === dir) return undefined
    }
  }
  const projectOf = config => {
    const key = canonical(config)
    if (projects.has(key)) return projects.get(key)
    const parsed = ts.getParsedCommandLineOfConfigFile(
      config,
      {},
      {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: diagnostic => {
          throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
        },
      },
    )
    if (parsed === undefined) throw new Error(`${config} could not be read`)
    const project = { parsed, files: new Set(parsed.fileNames.map(canonical)) }
    projects.set(key, project)
    return project
  }

  return (config, file, source) => {
    const importer = owner(file)
    return ts
      .preProcessFile(source, true, true)
      .importedFiles.flatMap(({ fileName: specifier }) => {
        if (!specifier.startsWith('.')) return []
        const other = owner(resolve(dirname(file), specifier))
        if (other === undefined || other === importer) return []
        const project = projectOf(config)
        if (!project.files.has(canonical(file))) return []
        const target = ts.resolveModuleName(specifier, file, project.parsed.options, ts.sys)
          .resolvedModule?.resolvedFileName
        if (target === undefined || !/\.[cm]?tsx?$/.test(target)) return []
        const held = (project.parsed.projectReferences ?? []).some(ref =>
          projectOf(ts.resolveProjectReferencePath(ref)).files.has(canonical(target)),
        )
        return held ? [] : [{ specifier, target }]
      })
  }
}
