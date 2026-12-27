import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'
import {fileURLToPath,URL} from 'node:url'
export default defineConfig({
  root:'web',base:'/roster/',plugins:[vue()],
  resolve:{alias:{'@':fileURLToPath(new URL('./src',import.meta.url))}},
  build:{outDir:'../mobile-dist',emptyOutDir:true,target:'safari15',rollupOptions:{output:{entryFileNames:'app.js',assetFileNames:'[name][extname]'}}}
})
