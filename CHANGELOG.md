# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/). NearCircle has not been released yet; earlier
history is in the git log.

## [Unreleased]

### Added

- **Apache License 2.0.** NearCircle is now licensed under Apache-2.0 (`LICENSE`, `NOTICE`),
  like the other Persistora Labs repositories. Until now no license had been chosen.
- **Repository standards shared with the other Persistora Labs repositories:** a code of
  conduct, this changelog, `CODEOWNERS`, a pull request template, issue forms, and Dependabot
  version updates for npm, GitHub Actions and Terraform.

### Changed

- **GitHub Actions are pinned to full commit SHAs** (with the version in a comment), so a moved
  tag cannot change what CI or the deploy workflow runs. Dependabot keeps the pins up to date.
