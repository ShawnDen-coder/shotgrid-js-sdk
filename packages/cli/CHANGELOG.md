# Changelog

- - -
## cli-0.3.2 - 2026-12-27
#### Bug Fixes
- (**cli**) emit single JSON help, preserve auth error causes, and sanitize explain output - (06d6768) - ShawnDeng-code

- - -

## cli-0.3.1 - 2026-12-27
#### Bug Fixes
- (**cli**) fix token refresh binding, filter coercion, abort handling, and schema checks - (e7105a7) - ShawnDeng-code
#### Documentation
- rewrite three-package docs, split SDK README, and group site navigation - (3df1c58) - ShawnDeng-code
#### Miscellaneous Chores
- add MIT license and package license metadata - (0e2bb8b) - ShawnDeng-code

- - -

## cli-0.3.0 - 2026-12-26
#### Features
- (**cli**) implement kubectl-style schema, read and safe CRUD commands - (6e80a24) - ShawnDeng-code
#### Tests
- migrate SDK and CLI test suites to Vitest - (c28a6f6) - ShawnDeng-code

- - -

## cli-0.2.0 - 2026-12-25
#### Features
- (**cli**) add persisted authentication profiles - (8908894) - ShawnDen-coder
#### Documentation
- (**cli**) document sign-in and profile management - (b97ee4b) - ShawnDen-coder
- explain how to install the ShotGrid CLI skill - (5a069e7) - ShawnDen-coder
#### Build system
- (**cli**) wire the SDK dependency into packaging - (628a96e) - ShawnDen-coder
#### Continuous Integration
- (**cli**) verify authentication on macOS and Linux - (de67af9) - ShawnDen-coder
- (**release**) publish SDK and CLI exclusively to GitHub Packages - (b6e3563) - ShawnDen-coder

- - -

## cli-0.1.0 - 2026-12-25
#### Features
- (**cli**) validate entity queries from flags, files and stdin with structured feedback - (38d6778) - ShawnDen-coder
- (**cli**) discover commands and describe their JSON schemas offline - (32deb5a) - ShawnDen-coder
#### Tests
- (**cli**) verify discovery, validation and process output contracts - (3483dc1) - ShawnDen-coder
- expand SDK and CLI coverage and centralize fixtures, TLC models and Lean proofs - (77fb2c2) - ShawnDen-coder
#### Build system
- (**release**) adopt Cocogitto for independent SDK and CLI releases and simplify package checks - (2d47287) - ShawnDen-coder
#### Continuous Integration
- (**release**) automate independent Cocogitto releases after master checks - (abb4299) - ShawnDen-coder
#### Refactoring
- (**workspace**) move SDK into packages and verify package boundaries, releases and formal models in CI - (3f9e062) - ShawnDen-coder
#### Miscellaneous Chores
- (**workspace**) register the private TypeScript CLI package - (984eb77) - ShawnDen-coder

- - -

