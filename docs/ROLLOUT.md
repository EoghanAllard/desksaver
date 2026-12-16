# Making DeskSaver available to the whole company

The proof of concept runs on one computer. This guide covers what it takes to make it available to all ~1,400 staff, with company Microsoft sign-in and as little upkeep as possible.

## Recommendation: Azure App Service with Microsoft sign-in

Your staff already have Microsoft work accounts, so Azure is the natural home. It also gives you Microsoft sign-in with almost no code.

| Piece | What to use | Why |
| --- | --- | --- |
| Hosting | **Azure App Service** (Linux, Node.js) | Fully managed: Microsoft patches the server, renews HTTPS certificates and restarts the app if it crashes. |
| Sign-in | App Service **built-in authentication** with **Microsoft Entra ID** | Turned on in the Azure portal. Only people in your tenant can get in, and the app receives each user's name and email. No passwords to manage. |
| Database | **Azure Database for PostgreSQL (Flexible Server)** or **Azure SQL Database** | Replaces the JSON file. Handles many people booking at once, with automatic backups. |
| Code and deploys | **GitHub** + **GitHub Actions** | Every change you push deploys itself. |

For ~600 people a day this fits comfortably on the smallest paid App Service plan and the smallest database tier. Use the [Azure pricing calculator](https://azure.microsoft.com/pricing/calculator/) for current prices in your region.

### Who can get in

- With built-in authentication set to your tenant only, anyone outside your company is turned away before reaching the app.
- To limit it further (for example to the WFH staff group), set **Assignment required = Yes** on the app's Enterprise Application in Entra and assign a group. See [Restrict your app to a set of users](https://learn.microsoft.com/entra/identity-platform/howto-restrict-your-app-to-a-set-of-users).
- Admins can come from an Entra group or an app role (for example "DeskSaver Admins"), so you manage them in Entra rather than in the app.
- Optional: turn on App Service **access restrictions** or a private endpoint so the app can only be reached from the office network or VPN.

## Code changes needed (roughly 1–2 weeks for one developer)

1. **Swap the JSON file for a database.** Tables: `users`, `buildings`, `spaces`, `bookings`. Add a database rule that stops two overlapping bookings for the same space, so clashes are blocked even when two people click at the same moment.
2. **Use Microsoft sign-in instead of passwords.** With built-in authentication, App Service passes the signed-in user to the app in the `X-MS-CLIENT-PRINCIPAL` headers. The app reads the name and email from there, creates the user on their first visit, and removes the login page and password code. Admin status comes from the Entra group or app role.
3. **Real floor plans.** Put the plan images in and position the desks (see README). A small "edit layout" screen for admins would save hand-editing coordinates.
4. **Settings in environment variables.** Database connection, booking rules and admin group, instead of values in the code.
5. **Nice to have:** Outlook calendar invites or Teams reminders for bookings and check-in (via Microsoft Graph), QR codes on desks for one-tap check-in, scheduled weekly reports emailed to facilities, and team "neighbourhoods" so teams can sit together.

## Steps to go live

1. **IT admin, ~1 hour.** Create an Azure resource group, an App Service (Node LTS), and a PostgreSQL or Azure SQL database.
2. **IT admin, ~15 minutes.** In the App Service, open **Authentication**, then **Add identity provider**, then **Microsoft**. Choose "current tenant only" and "require authentication". This creates the Entra app registration for you. See [Microsoft's quickstart](https://learn.microsoft.com/azure/app-service/scenario-secure-app-authentication-app-service).
3. **Developer.** Make the code changes above, connect the GitHub repo to the App Service with GitHub Actions, and load the real desks and offices.
4. **Pilot.** Open it to one team or one building for 2–4 weeks and gather feedback.
5. **Roll out.** Announce it, add a link in Teams (it can be pinned as a Teams tab), and hand the admin role to facilities.

## Ongoing upkeep

- Update Node.js versions in App Service roughly once a year when the current LTS reaches end of life.
- Database backups are automatic. Check the retention period once.
- Watch costs and alerts in the Azure portal (set a budget alert).
- Everything else, such as server patching and certificates, is handled by Azure.

## Quicker alternative: an internal server

If Azure isn't an option yet, the app can run on any always-on Windows or Linux server inside the company network, reachable at, say, `http://desksaver.yourcompany.local`. Install Node.js, run it as a service (for example with NSSM on Windows), and put it behind IIS or nginx for HTTPS. You'd still want the database and Microsoft sign-in changes. Without built-in authentication, add sign-in with Microsoft's MSAL library instead. You'd also own patching and backups yourself, so this means more upkeep than App Service.

Sources:
- [Authentication and authorization in Azure App Service](https://learn.microsoft.com/en-us/azure/app-service/overview-authentication-authorization)
- [Configure Microsoft Entra authentication for App Service](https://learn.microsoft.com/en-us/azure/app-service/configure-authentication-provider-aad)
- [Quickstart: Add app authentication to a web app on App Service](https://learn.microsoft.com/azure/app-service/scenario-secure-app-authentication-app-service)
- [Restrict your Microsoft Entra app to a set of users](https://learn.microsoft.com/entra/identity-platform/howto-restrict-your-app-to-a-set-of-users)
