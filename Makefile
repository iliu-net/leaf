PHPDOC_VERSION := v3.10.0
PHPDOC := phpDocumentor.phar
.PHONY: help test test-js test-phpunit test-integration \
				test-integration-auth test-integration-sync \
				clean dist-clean config-php config-samples \
				typecheck build-spa build serve serve-remote \
				docs docs-php docs-spa docs-clean \
				deploy

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' Makefile | sort | \
	  awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-30s\033[0m %s\n", $$1, $$2}'

test: test-js test-phpunit test-integration ## Run all tests (JS + PHPUnit + integration)

test-js: ## Run JavaScript unit tests (vitest)
	pnpm test

test-phpunit: ## Run PHPUnit unit tests
	# Do a basic syntax check first
	rc=0 ; 	for i in $$(find src/php -type f -name "*.php") ; do php -l $$i || rc=1 ; done ; exit $$rc
	composer install
	vendor/bin/phpunit -c tests/php/phpunit.xml

test-integration: ## Run integration tests (starts server, runs curl scripts)
	bash tests/integration/run.sh

api/config.php-sample: api/config.php
	sed -e "s!^[ 	]*define('JWT_SECRET',.*\$$!define('JWT_SECRET',   'CHANGE_ME_TO_A_LONG_RANDOM_STRING');!" < api/config.php > api/config.php-sample

demo/api/config.php-sample: demo/api/config.php
	sed -e "s!^[ 	]*define('JWT_SECRET',.*\$$!define('JWT_SECRET',   'CHANGE_ME_TO_A_LONG_RANDOM_STRING');!" < demo/api/config.php > demo/api/config.php-sample

config-samples:	api/config.php-sample demo/api/config.php-sample ## Rebuild config samples

config-php: ## Generate config.php files from samples.
	@set -x ; [ -f api/config.php ] || sed -e "s!^[ 	]*define('JWT_SECRET',.*\$$!define('JWT_SECRET',   '$$(php -r "echo bin2hex(random_bytes(32));")');!" > api/config.php < api/config.php-sample
	@set -x ; [ -f demo/api/config.php ] || sed -e "s!^[ 	]*define('JWT_SECRET',.*\$$!define('JWT_SECRET',   '$$(php -r "echo bin2hex(random_bytes(32));")');!" > demo/api/config.php < demo/api/config.php-sample

rotate-jwt: ## Rotate the JWT_SECRET in a config.php (usage: make rotate-jwt CONFIG=path/to/config.php)
	bin/rotate-jwt "$(CONFIG)"

clean:  config-samples ## Remove leftover test temp directories and build artifacts
	rm -rf /tmp/leaf-phpunit-* /tmp/leaf-integration-* /tmp/leaf-integration-env-*
	rm -rf dist/ deployment.tar.gz

dist-clean:	clean docs-clean ## Make the package ready for distibution

typecheck: ## Run TypeScript type checking (no emit)
	pnpm run typecheck

build-spa: typecheck ## Build the SPA bundle from TypeScript sources
	pnpm run build

build: build-spa config-samples ## Build everything (alias for build-spa)

serve: config-php ## Run test web server
	[ -d demo/spa ] || make demo-instance
	@datadir=$$(php api/index.php instance --data) ; \
		[ -d $$datadir ] || echo "DATA_ROOT: $$datadir -- will be created"
	@php -S localhost:9000 & php_pid=$$! ; \
	pnpm dev & dev_pid=$$! ; \
	trap "kill $$dev_pid $$php_id ; echo" EXIT ; \
	wait

# Override API_URL to point to a different remote (e.g. make serve-remote API_URL=https://other.example/api/)
serve-remote: deployment/outputs.sh ## Run dev server with API proxied to remote (API_URL)
	@. deployment/outputs.sh ; \
	set -x ; \
	API_PROXY_TARGET="$${SERVER_URL}spa/notes/" pnpm dev

# ── Instance management ──────────────────────────────────────────────────

demo-instance: ## Create/update the demo SPA instance
	[ -f dist/index.html ] || make build-spa
	rm -rf demo/spa
	mkdir -p demo/spa
	sed -e "s|apiBase: *'[^']*'|apiBase: '../api/'|" \
	    -e "s|<title>[^<]*</title>|<title>Leaf Demo</title>|" \
	    -e 's|<meta name="apple-mobile-web-app-title" content="[^"]*"|<meta name="apple-mobile-web-app-title" content="Leaf Demo"|' \
	    -e 's|<meta name="description" content="[^"]*"|<meta name="description" content="Leaf Demo — a Leaf notes instance"|' \
	    < dist/index.html > demo/spa/index.html
	sed -e 's|"name": *"[^"]*"|"name": "Leaf Demo"|' \
	    -e 's|"short_name": *"[^"]*"|"short_name": "Leaf Demo"|' \
	    -e 's|"description": *"[^"]*"|"description": "Leaf Demo — a Leaf notes instance"|' \
	    < dist/manifest.json > demo/spa/manifest.json
	for target in $$(ls -1 dist); do \
		[ ! -f "demo/spa/$$target" ] && ln -sfn "../../dist/$$target" "demo/spa/$$target"; \
	done

# ── Documentation ──────────────────────────────────────────────────

$(PHPDOC): ## Download the phpDocumentor PHAR (one-time)
	curl -sSLo $@ https://github.com/phpDocumentor/phpDocumentor/releases/download/$(PHPDOC_VERSION)/$@
	chmod +x $@

docs: docs-php docs-spa ## Generate all API documentation

docs-php: $(PHPDOC) ## Generate PHP API docs (phpDocumentor)
	./$(PHPDOC) -c phpdoc.dist.xml

docs-spa: ## Generate SPA API docs (TypeDoc)
	pnpm exec typedoc

docs-clean: ## Remove all generated documentation and the PHAR binary
	rm -rf docs/api docs/spa docs/.phpdoc-cache $(PHPDOC)

# ── deployment ──────────────────────────────────────────────────

deployment/outputs.sh: ## Deploy cloud instance
	@echo "Run OpenTofu apply" 1>&2 ; exit 1

deployment.tar.gz:	build-spa	## Create a deployment tarball
	@set -e ;t=$$(mktemp -d) ; trap "rm -rf $$t" EXIT ; \
	mkdir -p "$$t/leaf" ; \
	cp -av src/php "$$t/leaf/php" ; \
	cp -av dist "$$t/leaf/spa" ; \
	git describe --always --dirty=-M > "$$t/leaf/php/version.txt" ; \
	( cd "$$t/leaf/spa" && rm -f index.html manifest.json ) ; \
	tar -C "$$t" -zcvf "$@" leaf

deploy:	deployment.tar.gz		## deploy to remote server
	@. deployment/outputs.sh ; \
	( set -x ; ssh $${SSH_TARGET} tar -C /mnt/data/WebApps -zxf - < deployment.tar.gz ) && \
	echo 'cd /mnt/data/WebApps && rm -rf leaf-old && mv leaf-rt leaf-old && mv leaf leaf-rt' \
		| ssh $${SSH_TARGET} sh -xe

backup:
	. deployment/outputs.sh ; \
	ssh $${SSH_TARGET} sudo tar -C /mnt/data -zcf - . | tee backup.tar.gz | tar ztvf -
		
