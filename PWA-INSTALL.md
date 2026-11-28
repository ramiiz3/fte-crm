# FTE CRM v4.0.1 — App installation

The app has an install manifest, FTE icons (192 and 512 px, plus maskable Android icon), standalone display and a network-only service worker. Install FTE CRM is visible on the login screen and in the sidebar; it uses the browser install prompt when offered and otherwise displays platform instructions.

- Chrome / Edge on Mac or Windows: open the CRM, click Install FTE CRM or the browser install icon, and confirm.
- Android: open the deployed HTTPS CRM in Chrome, use Install app / Add to Home screen.
- iPhone / iPad: Safari → Share → Add to Home Screen (Open as Web App if offered).
- Safari on supported macOS: File → Add to Dock.

Localhost is a secure-context exception. For remote devices, install from the deployed HTTPS URL, not the Mac's 127.0.0.1 address. Availability varies by browser and OS. Install the live domain separately from the local development copy.

The PWA does not store CRM business data in Cache Storage or provide offline CRM operations. The browser may retain ordinary login/session state and theme preferences. Sign out on shared devices. The installed app uses exactly the same server, account and permissions; revoking a user session still takes effect on the server. The PWA does not run server-side scheduled automation or provide push notifications. Hostinger deployment and cron configuration remain separate.
