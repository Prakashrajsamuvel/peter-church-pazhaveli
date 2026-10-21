CSI ST. PETER'S CHURCH — WEBSITE DEPLOYMENT PACKAGE

CONTENTS
- Public website: index.html, about.html, contact.html, history.html, worship.html
- Website styles and scripts
- Images, including church photos and CSI collaboration logo
- Admin interface and Firebase client configuration

IMPORTANT BEFORE GOING LIVE
1. The homepage is named index.html (lowercase) for GitHub Pages compatibility.
2. Review and deploy restrictive Firestore Security Rules in Firebase Console before entering real member or financial data. The included firestore.rules file was empty in the supplied archive and must not be treated as security protection.
3. Confirm the church's worship time, heritage claim, contact details, and all captions before publishing.
4. Do not commit private credentials, passwords, service-account JSON files, or private keys. Firebase web config is client-side configuration; data access must be protected by Firestore Security Rules and Firebase Authentication.
5. Keep a backup of your current GitHub repository before replacing files.

GITHUB PAGES
- Upload the contents of this folder to the repository root (not the outer ZIP folder).
- Ensure index.html is in the repository root.
- In GitHub, open Settings > Pages and configure deployment from the main branch and root folder, if that is how your repository is set up.
- Wait for the deployment to finish, then test the homepage and all page links on desktop and mobile.

This package has not been tested against your live Firebase project or deployed hosting.
