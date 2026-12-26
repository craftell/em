import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  define: { __EMVIZ_SCREEN_MOCK_FIXTURE__: "false" }
});

