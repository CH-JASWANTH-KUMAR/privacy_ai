import { defineConfig } from 'wxt';

// PrivyAgent — Least-privilege Chrome Manifest V3 configuration.
// Uses activeTab + scripting + sidePanel with runtime content script injection
// (no broad <all_urls> host permissions, cookies, history, or storage).
// Host permissions and CSP connect-src are scoped strictly to the local
// PrivyAgent AI backend endpoint.
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'PrivyAgent',
    short_name: 'PrivyAgent',
    description: 'Your browser. Your data. Your control. Privacy-preserving browser AI agent foundation.',
    version: '0.1.0',
    permissions: ['sidePanel', 'activeTab', 'scripting'],
    host_permissions: [
      'http://localhost:8787/api/agent',
      'http://127.0.0.1:8787/api/agent',
    ],
    action: {
      default_title: 'Open PrivyAgent',
    },
    side_panel: {
      default_path: 'sidepanel.html',
    },
    content_security_policy: {
      extension_pages:
        "script-src 'self'; object-src 'self'; connect-src http://localhost:8787 http://127.0.0.1:8787;",
    },
  },
});
