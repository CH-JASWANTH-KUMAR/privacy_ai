import { defineConfig } from 'wxt';

// PrivyAgent — Least-privilege Chrome Manifest V3 configuration.
// Uses activeTab + scripting + sidePanel with runtime content script injection
// so we never request broad <all_urls> host permissions, cookies, history, or storage.
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'PrivyAgent',
    short_name: 'PrivyAgent',
    description: 'Your browser. Your data. Your control. Privacy-preserving browser AI agent foundation.',
    version: '0.1.0',
    permissions: ['sidePanel', 'activeTab', 'scripting'],
    action: {
      default_title: 'Open PrivyAgent',
    },
    side_panel: {
      default_path: 'sidepanel.html',
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self';",
    },
  },
});
