# Changelog

- - -
## sdk-1.2.2 - 2026-12-27
#### Bug Fixes
- (**sdk**) decode binary error bodies, tighten retry codes, and mark pre-dispatch errors not_sent - (698bfb2) - ShawnDeng-code

- - -

## sdk-1.2.1 - 2026-12-27
#### Bug Fixes
- (**sdk**) harden abort handling, error extraction, validation, and pagination - (ca7c12a) - ShawnDeng-code
#### Documentation
- rewrite three-package docs, split SDK README, and group site navigation - (3df1c58) - ShawnDeng-code
#### Tests
- migrate package and release-target tests to Vitest - (6e45dc2) - ShawnDeng-code
- migrate SDK and CLI test suites to Vitest - (c28a6f6) - ShawnDeng-code
#### Build system
- (**release**) adopt Cocogitto for independent SDK and CLI releases and simplify package checks - (2d47287) - ShawnDen-coder
#### Continuous Integration
- (**release**) publish SDK and CLI exclusively to GitHub Packages - (b6e3563) - ShawnDen-coder
- (**release**) automate independent Cocogitto releases after master checks - (abb4299) - ShawnDen-coder
#### Refactoring
- (**workspace**) move SDK into packages and verify package boundaries, releases and formal models in CI - (3f9e062) - ShawnDen-coder
#### Miscellaneous Chores
- add MIT license and package license metadata - (0e2bb8b) - ShawnDeng-code

- - -


## [1.2.0](https://github.com/ShawnDen-coder/shotgrid-js-sdk/compare/v1.1.2...v1.2.0) (2026-12-25)


### Features

* **files:** transfer single-part attachments and thumbnails ([230f7d1](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/230f7d1144bc8e9ad5e69af0b71702521da340a5))
* **http:** control auth replay, cancellation and request limits per operation ([b9366f0](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/b9366f0fb8e25dd87f9d2322205e28c48f39b1cd))
* **types:** support dynamic entity operations and extend schema and event types ([24ea0bf](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/24ea0bf48299cb45edf9ead2547b71fe0ece1ebb))

## [1.1.2](https://github.com/ShawnDen-coder/shotgrid-js-sdk/compare/v1.1.1...v1.1.2) (2026-03-09)


### Bug Fixes

* update ci ([f50946b](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/f50946bb26c4a8e6edd06f12ff44832645b4312e))

## [1.1.1](https://github.com/ShawnDen-coder/shotgrid-js-sdk/compare/v1.1.0...v1.1.1) (2026-03-09)


### Bug Fixes

* lint project ([0253515](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/02535157f22d12abe08c5e85d1c116efcd684200))

## [1.1.0](https://github.com/ShawnDen-coder/shotgrid-js-sdk/compare/v1.0.0...v1.1.0) (2026-03-09)

### Features

- add client ([909adec](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/909adecad2d295081f9916fbac256b16538775ce))
- add github action ([80b6684](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/80b66841e78d604de9bee90e2ae8b14fd7a6aab8))
- add logger ([1c823bb](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/1c823bb2b403e720d28da2044d75b57859df510f))
- init auth ([1b60db4](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/1b60db48aed59d2e3271b69d483c5b88b662a9ec))
- init auth ([89d06a6](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/89d06a682af992faf0e1d3f0f0104e098cbbb653))
- init auth ([561a9de](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/561a9dec3da19ada9bfbb6789c0744e95d869b95))
- init auth ([9cce273](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/9cce2736ade671ada5a619a586d8d975b3169bcb))
- init project ([bfa7dff](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/bfa7dff318bd554f75954847fbd0b0a3859b2ff5))
- update ([509b924](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/509b924be61c093dc4d4f7f30ff3ca63270d3a69))
- update ([13dcf47](https://github.com/ShawnDen-coder/shotgrid-js-sdk/commit/13dcf475168310fb191665ff98cb9a608f316660))
