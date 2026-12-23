# Contributing to NearStock

Welcome to the **NearStock** team repository! Follow this workflow so every team member can build features, fix bugs, and merge changes smoothly without conflicts or breaking the live Vercel deployment.

---

## 1. One-Time Setup

1. Accept the GitHub collaborator invitation for [`talhazubair-dev/Nearstock`](https://github.com/talhazubair-dev/Nearstock).
2. Clone the repository and configure your Git identity:
   ```bash
   git clone https://github.com/talhazubair-dev/Nearstock.git
   cd Nearstock
   git config user.name "Your Name"
   git config user.email "your-email@example.com"
   ```
3. *(Optional, for cloud dev)* Copy `.env.example` to `.env.local` and add local test keys if running `vercel dev`. **Never commit `.env` or API keys.**

---

## 2. Branch-Based Team Workflow

**Rule:** Never push untested work directly to `main`. Every push to `main` automatically deploys to live production (`https://nearstock-sigma.vercel.app`).

### Start a New Task
Always branch off the latest `main`:
```bash
git checkout main
git pull origin main
git checkout -b feat/your-feature-name
```

Recommended branch prefixes:
- `feat/<short-topic>` — new features (e.g., `feat/seller-analytics`)
- `fix/<short-topic>` — bug fixes (e.g., `fix/mobile-search-bar`)
- `docs/<short-topic>` — documentation & README updates
- `dsa/<short-topic>` — C++17 data structures & algorithm changes

### Save & Push Your Changes
Keep commits small and descriptive:
```bash
git status
git add <files-you-edited>
git commit -m "Add clear, concise summary of your change"
git push -u origin feat/your-feature-name
```

### Open a Pull Request (PR)
1. Go to GitHub → **Pull requests** → **New pull request**.
2. Compare `feat/your-feature-name` → `main`.
3. Fill out the PR checklist (summary, screenshots for UI changes, tests run).
4. Request a quick review from a teammate, then click **Squash and merge** (or **Merge pull request**).
5. Vercel automatically generates a **Preview URL** for every PR so you can test live before merging!

### Stay Synced & Resolve Conflicts
If `main` moved ahead while you were working:
```bash
git checkout main
git pull origin main
git checkout feat/your-feature-name
git merge main
# Resolve any conflict markers in your editor, then:
git add .
git commit -m "Merge latest main into feature branch"
git push
```

---

## 3. Coding & Sync Guidelines

- **C++17 & Vercel API Parity:** Changes to core search, ranking, store validation, or pickup order rules in `api/index.js` should also be mirrored in `src/nearstock.hpp`, `src/nearstock.cpp`, and `src/main.cpp`.
- **Map Engine Integrity:** Avoid breaking `web/map.js` or `api/routing.js` vector style switching, traffic routing, or touch/trackpad pan gestures.
- **No Binaries or Secrets:** Do not commit `.exe` builds, `.env` files, or API keys.
- **Quick Pre-PR Checks:**
  ```bash
  node --check api/index.js
  node --check web/app.js
  node --check web/map.js
  node --check web/chat.js
  python tests/api_test.py
  ```
