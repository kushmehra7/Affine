#!/usr/bin/env bash
# Creates the first account, which is also the server administrator. Works once:
# the server refuses as soon as any user exists.
#
# It talks to the server from inside its container, because Caddy blocks
# /api/setup so that no stranger can get there first.
#
#   sudo ./scripts/create-owner.sh
set -euo pipefail

KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

read -r -p "Email: " email
read -r -p "Name: " name
read -r -s -p "Password (8 to 32 characters): " password; echo
read -r -s -p "Password again: " again; echo
[[ "$password" == "$again" ]] || { echo "The passwords differ." >&2; exit 1; }

# Sent through standard input, so the password never shows in a process list.
printf '%s\n%s\n%s\n' "$email" "$name" "$password" |
  docker compose -f "$KIT_DIR/compose.yml" exec -T affine node -e '
    const [email, name, password] = require("node:fs").readFileSync(0, "utf8").split("\n");
    const ready = async () => {
      for (let i = 0; i < 60; i++) {
        const up = await fetch("http://127.0.0.1:3010/info").then(r => r.ok, () => false);
        if (up) return;
        if (!i) console.log("Waiting for the server to start...");
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    };
    ready().then(() => fetch("http://127.0.0.1:3010/api/setup/create-admin-user", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, name, password }),
    })).then(async res => {
      if (res.ok) return console.log("Owner created. Sign in at the site with this email.");
      console.error("Refused:", res.status, await res.text());
      process.exitCode = 1;
    }).catch(error => {
      console.error("Could not reach the server:", error.message);
      process.exitCode = 1;
    });
  '
