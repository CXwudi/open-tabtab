import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";

export default defineConfig({
  srcDir: "src",
  modules: ["@wxt-dev/module-react"],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: "Open TabTab",
    description:
      "Organize tabs, Chrome Tab Groups, and Markdown notes across Spaces and Collections.",
    homepage_url: "https://github.com/CXwudi/open-tabtab",
    minimum_chrome_version: "120",
    icons: {
      16: "icon/16.png",
      32: "icon/32.png",
      48: "icon/48.png",
      128: "icon/128.png",
    },
    action: {
      default_title: "Open TabTab",
      default_icon: {
        16: "icon/16.png",
        32: "icon/32.png",
        48: "icon/48.png",
        128: "icon/128.png",
      },
    },
    commands: {
      "open-dashboard": {
        suggested_key: {
          default: "Ctrl+Shift+O",
          mac: "Command+Shift+O",
        },
        description: "Open Open TabTab in a new tab",
      },
      "focus-dashboard": {
        suggested_key: {
          default: "Ctrl+Shift+P",
          mac: "Command+Shift+P",
        },
        description: "Focus or open Open TabTab",
      },
    },
    permissions: ["storage", "tabs", "tabGroups", "unlimitedStorage", "alarms"],
  },
});
