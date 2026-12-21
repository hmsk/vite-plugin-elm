import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import react from '@vitejs/plugin-react'
import plugin from 'vite-plugin-elm'
import { transform } from 'elm-optimize-level-2'

export default defineConfig(({ command }) => {
  // `npm run build:eol2` optimizes the compiled code further with elm-optimize-level-2
  const elmPlugin = () =>
    plugin({
      ...(command === 'build' && !!process.env.EOL2 ? { postprocess: (compiled) => transform(compiled, true) } : {}),
      // The e2e tests run an elm that takes longer
      ...(process.env.PATH_TO_ELM ? { pathToElm: process.env.PATH_TO_ELM } : {}),
      // The e2e tests name Msgs to leave out of `window.__VITE_PLUGIN_ELM__.msgs()`
      ...(process.env.IGNORE_MSGS ? { devtools: { ignoreMsgs: process.env.IGNORE_MSGS.split(',') } } : {}),
    })

  return {
    plugins: [
      elmPlugin(),
      // For custom elements of Elm in Vue and React
      vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('elm-') } } }),
      react(),
    ],
    worker: {
      format: 'es' as const,
      plugins: () => [elmPlugin()],
    },
    build: {
      rollupOptions: {
        input: {
          main: resolve(import.meta.dirname, 'index.html'),
          application: resolve(import.meta.dirname, 'application.html'),
          elements: resolve(import.meta.dirname, 'elements.html'),
          customElements: resolve(import.meta.dirname, 'custom-elements.html'),
          customElementsVue: resolve(import.meta.dirname, 'custom-elements-vue.html'),
          customElementsReact: resolve(import.meta.dirname, 'custom-elements-react.html'),
          raw: resolve(import.meta.dirname, 'raw.html'),
          worker: resolve(import.meta.dirname, 'worker.html'),
        },
      },
    },
  }
})
