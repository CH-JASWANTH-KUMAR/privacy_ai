import { defineConfig } from 'wxt';

// AgentKavach — Least-privilege Chrome Manifest V3 configuration.
// Uses activeTab + scripting + sidePanel with runtime content script injection
// (no broad <all_urls> host permissions, cookies, history, or storage).
// Chrome host_permissions operate at origin scope; backend route enforcement
// (/api/agent POST + Bearer pairing token) is enforced independently on the server.
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'AgentKavach',
    short_name: 'AgentKavach',
    description:
      'Your browser. Your data. Your control. AgentKavach locally detects and redacts sensitive browser information before allowing sanitised context to reach cloud AI models.',
    version: '0.1.0',
    permissions: ['sidePanel', 'activeTab', 'scripting'],
    host_permissions: ['http://127.0.0.1:8787/*'],
    action: {
      default_title: 'Open AgentKavach',
    },
    side_panel: {
      default_path: 'sidepanel.html',
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self'; connect-src http://127.0.0.1:8787;",
    },
  },
});
