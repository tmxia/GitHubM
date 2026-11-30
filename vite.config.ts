import { defineConfig } from "vite";
const aiEnabled = process.env.VITE_AI_ENABLED !== "false";
const AI_STUB = path.resolve(__dirname, "./src/pages/_AiStub.tsx");
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import path from "path";

// react-markdown / 代码高亮生态的传递依赖：随 markdown 异步 chunk 加载，
// 不进首屏 vendor 兜底桶。
const MD_DEPS_RE = /node_modules[\\/](unified|micromark[a-z-]*|mdast-[a-z-]*|hast-[a-z-]*|vfile[a-z-]*|unist-[a-z-]*|remark-[a-z-]*|rehype-[a-z-]*|lowlight|highlight\.js|parse5|property-information|web-namespaces|zwitch|trough|bail|devlop|hastscript|markdown-table|longest-streak|space-separated-tokens|comma-separated-tokens|html-void-elements|html-url-attributes|estree-util[a-z-]*|decode-named-character-reference|ccount|escape-string-regexp|inline-style-parser|style-to-js|style-to-object|entities|xml-url-attributes|character-entities[a-z-]*|trim-lines|is-plain-obj|hast-util-[a-z-]*|mdast-util-[a-z-]*)[\\/]/;

// https://vite.dev/config/
export default defineConfig({
  // './' 使静态资源使用相对路径，确保在 GitHub Pages 子目录或 WebView file:// 下正确加载
  base: "./",
  plugins: [
    react(),
    svgr({
      svgrOptions: {
        icon: true,
        exportType: "named",
        namedExport: "ReactComponent",
      },
    }),
    // ── 移除 crossorigin 属性（WebView file:// 白屏修复）──────────
    // Vite 默认为 type="module" script 和 stylesheet link 添加 crossorigin，
    // 该属性会在 file:// 协议下触发 CORS 预检，而 file:// 协议没有 Origin，
    // 导致 WebView 静默拒绝加载脚本和样式，产生白屏。
    // GitHub Pages 不受影响（https:// 同源，crossorigin 可有可无）。
    {
      name: "remove-crossorigin",
      transformIndexHtml(html: string) {
        return html
          .replace(/<script\b([^>]*)\s+crossorigin\b([^>]*)>/g, "<script$1$2>")
          .replace(/<link\b([^>]*)\s+crossorigin\b([^>]*?)>/g, "<link$1$2>");
      },
    },
  ],
  resolve: {
    alias: [
      // lite 构建时把 AI 页面替换成 stub，真实文件不进依赖图
      ...(aiEnabled ? [] : [
            // 核心修复：精准拦截 V2 页面，强制指向空壳组件，彻底切断依赖链
            { find: /^@\/pages\/AiAssistantV2Page$/, replacement: AI_STUB },
            { find: /^@\/pages\/AiSettingsPage$/, replacement: AI_STUB },
            { find: /^@\/pages\/AiAssistantPage$/, replacement: AI_STUB },
            { find: /^@\/components\/ai\/AiSettingsSection$/, replacement: path.resolve(__dirname, "./src/components/ai/_AiSettingsStub.tsx") },
            // 防止漏网之鱼：Lite 版直接拦截所有 ai-v2 深层依赖
            { find: /^@\/ai-v2\/.*$/, replacement: AI_STUB },
          ]),
      { find: "@", replacement: path.resolve(__dirname, "./src") },
    ],
  },
  // ── Vitest 配置 ────────────────────────────────────────────────────
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/tests/setup.ts"],
    include: ["src/tests/**/*.test.ts", "src/tests/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      include: ["src/services/**", "src/pages/**", "src/utils/**"],
      reporter: ["text", "html"],
    },
  },
  build: {
    // 关闭 sourcemap，减小 APK 内嵌包体积
    sourcemap: false,
    // 静态资源统一放 assets/ 目录
    assetsDir: "assets",
    chunkSizeWarningLimit: 2000,
    // 关闭 <link rel="modulepreload">：
    // WebView 以 file:// 加载时，modulepreload 会触发额外的文件请求，
    // 在部分 Android 版本中会因 file:// 跨资源限制而静默失败，导致白屏/黑屏
    // Vite 7 默认 preload 动态 import 页面的依赖，导致首屏多下载 charts/editor
    modulePreload: {
      polyfill: false,
      resolveDependencies: (_filename, deps) =>
        deps.filter((dep) => {
          if (dep.includes('charts-')) return false;
          if (dep.includes('editor-')) return false;
          if (dep.includes('markdown-')) return false;
          if (dep.includes('video-')) return false;
          if (dep.includes('AiAssistantPage-')) return false;
          if (dep.includes('CodeBrowserPage-')) return false;
          if (dep.includes('radix-alert-dialog-')) return false;
          if (dep.includes('radix-context-menu-')) return false;
          return true;
        }),
    },
    rollupOptions: {
      output: {
        // 应用已通过 WebViewAssetLoader 挂载到 https://appassets.androidplatform.net/，
        // 不再受 file:// 协议限制，可以安全启用代码分割。
        manualChunks: (id) => {
          if (!id.includes("node_modules")) return;
          if (id.includes("@codemirror") || id.includes("@uiw") ||
              id.includes("@lezer") || id.includes("w3c-keyname") ||
              id.includes("style-mod") || id.includes("@marijn") || id.includes("crelt")) return "editor";
          if (id.includes("recharts") || id.includes("d3-")) return "charts";
          if (id.includes("video-react") || id.includes("video.js")) return "video";
          // pdfjs-dist 体积大（主库 ~737KB 未压缩）：拆为独立 pdf chunk，
          // 不并入 vendor 兜底桶，避免兜底桶被 PDF 渲染运行时撑大。
          if (id.includes("pdfjs-dist")) return "pdf";
          if (id.includes("streamdown") || id.includes("react-markdown") || MD_DEPS_RE.test(id)) return "markdown";
          if (id.includes("lucide-react")) return "icons";
          if (id.includes("react-dom") || id.includes("scheduler") || /[/\\]react[/\\]/.test(id)) return "react";
          if (id.includes("@radix-ui/react-icons")) return "radix-icons";
          if (id.includes("@radix-ui/react-")) {
            const m = id.match(/@radix-ui\/react-([a-z-]+)/);
            if (m) return `radix-${m[1]}`;
          }
          if (id.includes("@radix-ui")) return "radix";
          return "vendor";
        },
      },
    },
  },
});
