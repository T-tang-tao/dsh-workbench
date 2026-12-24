import { readFile } from 'node:fs/promises'
import { transform } from 'esbuild'

/** Styles are injected as text by the DSH ModuleLoader. esbuild's text loader
 * does not compress CSS itself. Only remove insignificant whitespace/comments,
 * leaving syntax/identifiers/declarations intact and keeping legal comments. */
export function minifyCssText(source, sourcefile) {
  return transform(source, { loader: 'css', minifyWhitespace: true, charset: 'utf8', legalComments: 'inline', sourcefile })
}

export function cssTextPlugin() {
  return {
    name: 'minify-css-text',
    setup(builder) {
      builder.onLoad({ filter: /\.css$/ }, async ({ path }) => {
        const { code, warnings } = await minifyCssText(await readFile(path, 'utf8'), path)
        return { contents: code, loader: 'text', warnings, watchFiles: [path] }
      })
    },
  }
}
