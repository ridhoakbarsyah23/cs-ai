AI_SERVICE_IMAGE = ai-service-docker
AI_SERVICE_TESTS ?= tests
AI_SERVICE_PATTERN ?= test*.py

.PHONY: test-ai test-ai-local

test-ai:
	docker compose run --rm --no-deps -v "$(CURDIR)/ai-service:/app" $(AI_SERVICE_IMAGE) python -m unittest discover -s $(AI_SERVICE_TESTS) -p "$(AI_SERVICE_PATTERN)"

test-ai-local:
	cd ai-service && .venv/bin/python -m unittest discover -s $(AI_SERVICE_TESTS) -p "$(AI_SERVICE_PATTERN)"
