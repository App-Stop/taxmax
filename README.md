# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## Profiles and campaign links

The customer profile reads `GET /users/me` and saves personal information through
`PATCH /users/me`. Photos use the backend's presigned storage upload and profile
picture removal endpoints. SSNs are displayed and cached using only their last four digits.

Campaigns use the team-authenticated `/campaigns` API for paginated search, detail,
creation, editing and deletion. Only the `role` from `/team/me` grants admin actions.
The dashboard displays visits, verified conversions, rates and expiration. Demo
campaign/referral statistics have been removed from this screen; the guide does
not define a referral API.

Share links are always the API's `url`. QR preview, download and print fetch the
API's `qrUrl` with the team Bearer token; blob URLs are released after use. New
dates are sent at 23:59:59 UTC. Editing a title preserves the existing slug, and
slug changes warn that old printed QR codes still work.

Campaign redirects can land at `/onboarding` or the website root. The frontend
stores `campaignToken` in session storage, removes campaign parameters from the
address bar, and passes the token to `/onboarding/start` when starting a new
draft. Attribution is retained until successful verification and sent to both
`/auth/otp/verify` (email signup through the login screen) and `/onboarding/verify`
(including resumed drafts). Failed requests retain it for retry. Existing drafts
are reused, and concurrent start calls share one request. The backend keeps any
campaign already attached to a draft, otherwise it uses the verification token.
Expired/deleted campaigns do not prevent signup. A conversion is counted once
when a new customer verifies their account; existing customer and team logins
do not count as conversions.

Before printing production QR codes, the backend deployment needs its permanent
public `APP_URL` and a `FRONTEND_ONBOARDING_URL` pointing to the deployed frontend,
such as `https://<frontend-domain>/onboarding`. Configure hosting to serve
`index.html` for `/onboarding`. The production domains must be confirmed by the
deployment owner; the frontend does not construct campaign URLs.

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
