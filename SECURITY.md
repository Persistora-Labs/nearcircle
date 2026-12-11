# Security policy

## Reporting a vulnerability

Please **do not** open a public issue. Use GitHub's private vulnerability reporting instead: **Security → Report a vulnerability** on this repository.

Please include:

- what you found;
- how to reproduce it;
- the impact you expect.

We aim to:

- acknowledge reports within 3 business days;
- give a remediation plan within 10 business days for confirmed issues.

**Location privacy.** Issues that could reveal a member's location more precisely than the product intends are treated as critical. Examples:

- trilateration through distance labels;
- recovering the cells behind areas;
- image metadata surviving upload.

## Scope

- In scope: this repository's code, and the deployed NearCircle web app and API, once launched.
- Out of scope:
  - denial-of-service testing;
  - social engineering;
  - physical attacks;
  - testing against other members' accounts.

Please use your own test accounts.

## Handling secrets

- No credentials, tokens, keys or personal data belong in this repository.
- Deployed secrets live in AWS SSM Parameter Store.
- CI authenticates to AWS with GitHub OIDC; there are no stored AWS keys.
- If you find a secret committed here, report it as above.
