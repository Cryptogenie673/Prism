import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { demoPriceAdapter } from './tools/dev-price-adapter.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), demoPriceAdapter()],
})
