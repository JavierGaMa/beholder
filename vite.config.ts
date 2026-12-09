import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  test: { css: { include: [/theme\.css/] } },
  server: {
    port: 1420,
    strictPort: true,
  },
});
