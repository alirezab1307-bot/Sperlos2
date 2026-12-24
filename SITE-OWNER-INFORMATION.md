# Website and Hosting Information

## Website

- **Domain:** `amlaksperlos.ir`
- **Public website:** https://amlaksperlos.ir/
- **Management panel:** https://amlaksperlos.ir/panel

## Hosting and DNS

- **Origin server IPv4:** `85.208.255.120`
- **Reported server hostname:** `cloudservice-443284`
- **DNS/CDN provider:** IranServer CDN
- **Nameservers listed in the provider panel:** `ns1.f95.com`, `ns2.f95.com`
- **CDN proxy status:** Not confirmed. When proxying is enabled, public DNS may show CDN edge addresses rather than the origin IP above.

## HTTPS

The operator reported that a Let's Encrypt certificate was installed and automatic renewal was configured on 28 October 2026. This note records the reported status; it is not an independent check of the current server or provider settings. Please verify the website and certificate with the hosting/DNS provider.

## Source package contents

- `server.js` contains the application server and API.
- `public/` contains the public website, management panel, styles, scripts, and brand assets.
- `tools/` contains application maintenance utilities.
- `package.json` and `package-lock.json` describe the application's runtime dependencies.

## Access and data

This package does not include the production database, live customer records, uploaded property photos, `.env` configuration, or account credentials. The owner should receive website administrator, hosting, DNS/CDN, and server access details separately through a secure channel. Keep those credentials and production backups under the owner's control.
