#!/bin/bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null; then echo 'Install Node.js 24 LTS from https://nodejs.org first.'; read -r; exit 1; fi
npm start
