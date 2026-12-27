import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Adds a Content-Security-Policy <meta> tag to the PRODUCTION build (the dev
 * server needs inline scripts for hot reload, so it is left alone).
 *
 * The policy is the main defence in depth against XSS: even if an injection bug
 * slipped in, the browser would refuse to run inline scripts, load scripts from
 * other sites, or send data to hosts that are not listed here.
 *
 * `frame-ancestors` cannot be set from a <meta> tag: send it as an HTTP header
 * from your web server (see SECURITY.md).
 */
function contentSecurityPolicy(apiUrl: string, wsUrl: string, assetsUrl: string): Plugin {
  const origin = (u: string) => {
    try {
      return new URL(u).origin;
    } catch {
      return '';
    }
  };
  const api = origin(apiUrl);
  const ws = origin(wsUrl.replace(/^ws/, 'http')).replace(/^http/, 'ws');
  const assets = assetsUrl ? origin(assetsUrl) : '';
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", // inline styles come from Tailwind/animations
    "font-src 'self' https://fonts.gstatic.com data:",
    `img-src 'self' data: blob: ${api}`.trim(), // avatars are served by the API
    `connect-src 'self' ${api} ${ws} ${assets}`.trim(),
    "frame-src 'self'", // the sandboxed sample viewer in the Teardown Bay
    `media-src 'self' blob: ${api}`.trim(), // your own takes, and the shared songs the API streams

    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');

  return {
    name: 'inject-content-security-policy',
    apply: 'build',
    // The same policy as real HTTP headers, which can also forbid framing. Include this file in your web
    // server's config (nginx syntax; see SECURITY.md).
    generateBundle() {
      const headers = [
        ['Content-Security-Policy', `${policy}; frame-ancestors 'none'`],
        ['X-Content-Type-Options', 'nosniff'],
        ['Referrer-Policy', 'no-referrer'],
        ['X-Frame-Options', 'DENY'],
      ];
      this.emitFile({
        type: 'asset',
        fileName: 'security-headers.conf',
        source: headers.map(([k, v]) => `add_header ${k} "${v}" always;`).join('\n') + '\n',
      });
    },
    transformIndexHtml(html) {
      return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
    },
  };
}

/**
 * Adds the absolute og:url and og:image to the PRODUCTION build when VITE_PUBLIC_URL is set (for example
 * https://play.example.com). Link previews need absolute URLs, and the app does not know its own address at build time otherwise.
 */
function openGraphUrls(publicUrl: string): Plugin {
  const base = publicUrl.replace(/\/+$/, '');
  return {
    name: 'inject-open-graph-urls',
    apply: 'build',
    transformIndexHtml(html) {
      if (!/^https?:\/\/[^\s"'<>]+$/.test(base)) return html;
      const tags = `<meta property="og:url" content="${base}/" />\n    <meta property="og:image" content="${base}/og-default.png" />\n    <meta name="twitter:image" content="${base}/og-default.png" />`;
      return html.replace('<meta name="twitter:card"', `${tags}\n    <meta name="twitter:card"`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  const apiUrl = env.VITE_API_URL || 'http://localhost:8080';
  const wsUrl = env.VITE_WS_URL || apiUrl.replace(/^http/, 'ws');
  return {
    plugins: [react(), contentSecurityPolicy(apiUrl, wsUrl, env.VITE_ASSETS_URL || ''), openGraphUrls(env.VITE_PUBLIC_URL || '')],
    server: {
      port: 5173,
      open: true,
    },
  };
});