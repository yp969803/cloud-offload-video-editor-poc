.PHONY: help run up server dev engine test agent stop clean
ENGINE_BIN = engine/target/release/engine-cli
WASM_PKG = src/poc/engine-pkg/engine.js

help: ## list targets
	@grep -E '^[a-z]+:.*##' $(MAKEFILE_LIST) | sed 's/:.*##/ -/'

run: up $(ENGINE_BIN) $(WASM_PKG) ## start everything: MinIO, server, Vite (Ctrl-C stops server and Vite); open http://localhost:5173/#poc
	$(MAKE) -j2 server dev

up: ## MinIO (S3 stand-in) on :9000, console :9001
	docker compose up -d

server: ## presign + ffmpeg proxy builder + Yjs relay + /render-frame on :8787
	npm run server

dev: ## Vite dev server on :5173
	npm run dev

engine $(ENGINE_BIN) $(WASM_PKG): ## build the Rust engine (native CLI + WASM package)
	npm run engine

test: ## concurrent-edit validity test (5 users x 2,000 clips)
	npm run test3

agent: ## script "agent" moves a clip in the shared timeline
	npm run agent

stop: ## stop MinIO (data kept in the docker volume)
	docker compose down

clean: ## stop MinIO and delete its data and local work files
	docker compose down -v
	rm -rf .work
