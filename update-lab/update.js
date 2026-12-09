(function () {
  "use strict";

  const Core = window.PlicUpdateCore;
  const $ = (selector) => document.querySelector(selector);
  const PHASE_LABELS = {
    idle: "Готово к проверке",
    checking: "Этап 1 из 5 · Проверка",
    downloading: "Этап 2 из 5 · Загрузка",
    paused: "Загрузка приостановлена",
    verifying: "Этап 3 из 5 · Проверка файла",
    installing: "Этап 4 из 5 · Установка (mock)",
    rollback: "Этап 5 из 5 · Откат (mock)",
    rollback_error: "Откат не подтверждён",
    done: "Демонстрация завершена",
    error: "Нужна проверка"
  };
  const STEP_ORDER = ["checking", "downloading", "verifying", "installing", "rollback", "rollback_error", "done", "error"];
  const TOTAL_BYTES = 5600000;
  const stateText = $("#details-output code");
  let state = { ...Core.INITIAL_STATE };
  const attempts = new Map();
  let transportSequence = 0;
  let transportPaused = false;
  let resumeWaiters = [];

  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
  async function waitWhilePaused() {
    while (transportPaused) await new Promise((resolve) => resumeWaiters.push(resolve));
  }

  function emit(type, payload, generation) {
    transportSequence += 1;
    state = Core.reduce(state, { ...payload, type, generation, eventSequence: transportSequence });
    render();
  }

  function bytes(value) {
    return new Intl.NumberFormat("ru-RU").format(value);
  }

  async function digestText(value) {
    const bytesToHash = new TextEncoder().encode(value);
    const digest = await window.crypto.subtle.digest("SHA-256", bytesToHash);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  async function makePackageIdentity(scenario, version) {
    const packageId = `mock-plink-${scenario}`;
    const sha256 = await digestText(`${packageId}\u0000${version}\u0000synthetic-package-payload`);
    return { packageId, version, sha256 };
  }

  function phaseCopy() {
    if (state.phase === "rollback_error") {
      const copy = Core.ERROR_COPY["UPDATE-ROLLBACK"];
      return { title: copy.title, body: copy.message, hint: copy.action };
    }
    if (state.errorCode && (state.phase === "error" || state.phase === "rollback")) {
      const copy = Core.ERROR_COPY[state.errorCode];
      return { title: copy.title, body: copy.message, hint: copy.action };
    }
    if (state.phase === "checking") return { title: "Проверяем обновление", body: "Сверяем доступность и совместимость демонстрационной сборки.", hint: "Проверка выполняется." };
    if (state.phase === "downloading") {
      const stagedFallback = state.details && state.details.stagedFromSyncedDir;
      const identityReset = state.details && state.details.resumeResetReason === "package_identity_changed";
      const resumed = state.details && state.details.resumed && state.receivedBytes > 0;
      const body = identityReset
        ? "Идентификатор пакета, версия или SHA изменились. Старые байты не используются; загрузка начинается с начала."
        : resumed
          ? `Манифест совпал по package ID, версии и SHA-256. Продолжаем с ${bytes(state.receivedBytes)} байт.`
          : stagedFallback
            ? "Выбранная папка синхронизируется с OneDrive. Для mock-пакета используется временный локальный staging-каталог; синхронизируемая папка не изменяется."
            : "Показываем полученные байты. Файл существует только в mock-сценарии.";
      return { title: "Загружаем обновление", body, hint: "Не закрывайте окно, если хотите увидеть ход демонстрации." };
    }
    if (state.phase === "paused") return { title: "Загрузка приостановлена", body: "Полученные байты сохранены в mock-сессии. Продолжение возобновит загрузку с этого места.", hint: "Нажмите «Продолжить загрузку», чтобы продолжить." };
    if (state.phase === "verifying") return { title: "Проверяем целостность", body: "До успешной проверки установка не начинается.", hint: "Проверка выполняется." };
    if (state.phase === "installing") return { title: "Имитируем установку", body: "Настоящие файлы и версия Плика не меняются.", hint: "Установка выполняется только внутри демонстрации." };
    if (state.phase === "rollback") return { title: "Возвращаем предыдущее состояние", body: "Симулируем откат после ошибки установки.", hint: "Дождитесь результата отката." };
    if (state.phase === "done" && state.outcome === "installed") return { title: "Демонстрация установки завершена", body: "Внутри макета показана новая demo-версия. Плик на устройстве не обновлялся.", hint: "Можно выбрать другой сценарий и начать заново." };
    if (state.phase === "done" && state.outcome === "rolled_back") return { title: "Откат mock завершён", body: "Установка не применена; демонстрация сохранила прежнюю версию.", hint: "Можно выбрать другой сценарий и начать заново." };
    if (state.phase === "done" && state.outcome === "no_update") return { title: "Обновлений нет", body: "Проверка завершена. Установленная версия не менялась.", hint: "Можно проверить другой сценарий." };
    if (state.phase === "error") return { title: "Попытка остановлена", body: "Пакет не установлен. Установленная версия не менялась.", hint: "Проверьте причину выше и запустите безопасный повтор." };
    return { title: "Перед началом можно выбрать сценарий", body: "Это макет: реальные файлы и установленная версия не меняются.", hint: "Выберите сценарий и запустите демонстрацию." };
  }

  function renderDetails() {
    const diagnostics = {
      code: state.errorCode,
      phase: state.phase,
      generation: state.generation,
      eventSequence: state.eventSequence,
      scenario: state.scenario,
      packageIdentity: state.packageIdentity,
      resumeCandidate: state.resumeCandidate,
      downloadLocation: $("#download-location").value,
      stagingLocation: state.details && state.details.stagingLocation,
      installLocation: $("#install-location").value,
      receivedBytes: state.receivedBytes,
      totalBytes: state.totalBytes,
      installedVersion: state.installedVersion,
      targetVersion: state.targetVersion,
      outcome: state.outcome,
      transport: "mock; no network request",
      details: state.details || {}
    };
    stateText.textContent = JSON.stringify(diagnostics, null, 2);
  }

  function renderSteps() {
    const activePhase = state.phase === "paused" ? "downloading" : state.phase;
    const activeIndex = STEP_ORDER.indexOf(activePhase);
    const failedIndex = state.phase === "error" ? STEP_ORDER.indexOf(state.errorAtPhase) : -1;
    document.querySelectorAll("#journey-steps li").forEach((item) => {
      const index = STEP_ORDER.indexOf(item.dataset.phase);
      const failed = state.phase === "error" && item.dataset.phase === state.errorAtPhase;
      item.classList.toggle("is-current", item.dataset.phase === activePhase);
      item.classList.toggle("is-complete", index >= 0 && (failedIndex >= 0 ? index < failedIndex : activeIndex >= 0 && index < activeIndex));
      item.classList.toggle("is-error", failed);
      if (item.dataset.phase === activePhase) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
  }

  function render() {
    const copy = phaseCopy();
    $("#phase-label").textContent = PHASE_LABELS[state.phase] || "Статус обновления";
    $("#message-title").textContent = copy.title;
    $("#message-body").textContent = copy.body;
    $("#action-hint").textContent = copy.hint;
    $("#progress").value = state.totalBytes ? state.receivedBytes / state.totalBytes : 0;
    $("#progress").setAttribute("aria-valuetext", `${bytes(state.receivedBytes)} из ${bytes(state.totalBytes)} байт`);
    $("#progress-bytes").textContent = `${bytes(state.receivedBytes)} из ${bytes(state.totalBytes)} байт`;
    $("#progress-label").textContent = state.phase === "error" && state.errorCode === "UPDATE-NETWORK" ? "Сохранено для безопасного повтора" : "Загружено";
    $("#version-status").textContent = state.outcome === "installed"
      ? `В demo-макете версия изменилась на ${state.installedVersion}. Реальная версия Плика не менялась.`
      : state.outcome === "rollback_failed"
        ? "Состояние версии в mock не подтверждено. Реальная установка не затрагивалась."
        : `Установленная версия: ${state.installedVersion}. Доступно в mock: ${state.outcome === "no_update" ? "обновлений нет" : state.targetVersion}.`;
    $("#start-button").disabled = Core.isBusy(state);
    $("#scenario").disabled = Core.isBusy(state);
    $("#install-location").disabled = Core.isBusy(state);
    $("#download-location").disabled = Core.isBusy(state);
    $("#retry-button").hidden = state.phase !== "error" || state.errorCode === "UPDATE-UNSUPPORTED-BUILD" || state.phase === "rollback_error";
    $("#retry-button").disabled = Core.isBusy(state);
    $("#pause-toggle").hidden = state.phase !== "downloading" && state.phase !== "paused";
    $("#pause-toggle").textContent = state.phase === "paused" ? "Продолжить загрузку" : "Приостановить загрузку";
    $("#pause-toggle").setAttribute("aria-pressed", String(state.phase === "paused"));
    renderSteps();
    renderDetails();
  }

  function start() {
    if (Core.isBusy(state)) return;
    const scenario = $("#scenario").value;
    const firstAttempt = !attempts.has(scenario);
    if (firstAttempt && scenario === "other-disk") $("#install-location").value = "another-disk";
    if (firstAttempt && (scenario === "disk" || scenario === "permission")) $("#install-location").value = "local";
    if (firstAttempt && scenario === "onedrive") {
      $("#download-location").value = "onedrive";
      $("#install-location").value = "local";
    }
    if (firstAttempt && scenario === "onedrive-install") $("#install-location").value = "onedrive";
    const isOlder = scenario === "older-version";
    state = Core.reduce(state, {
      type: "START",
      scenario,
      installedVersion: isOlder ? "older build (mock)" : undefined,
      targetVersion: isOlder ? "supported current build (mock)" : undefined
    });
    if (state.phase !== "checking") return;
    transportPaused = false;
    resumeWaiters.forEach((resolve) => resolve());
    resumeWaiters = [];
    const attempt = (attempts.get(scenario) || 0) + 1;
    attempts.set(scenario, attempt);
    transportSequence = 0;
    const generation = state.generation;
    render();
    runMock(scenario, generation, attempt).catch((error) => {
      emit("CHECK_FAILED", { code: "UPDATE-METADATA", details: { reason: "mock_metadata_or_digest_error", message: String(error) } }, generation);
    });
  }

  async function runMock(scenario, generation, attempt) {
    await sleep(220);
    await waitWhilePaused();
    if (scenario === "network-tls" && attempt === 1) {
      emit("CHECK_FAILED", { code: "UPDATE-NETWORK", details: { stage: "check", transport: "TLS EOF", httpStatus: null } }, generation);
      return;
    }
    if (scenario === "app-running") {
      emit("CHECK_FAILED", { code: "UPDATE-APP-RUNNING", details: { stage: "check", runningInstances: 1 } }, generation);
      return;
    }
    if (scenario === "unsupported") {
      emit("CHECK_FAILED", { code: "UPDATE-UNSUPPORTED-BUILD", details: { stage: "check", os: "mock OS", architecture: "mock architecture" } }, generation);
      return;
    }
    if (scenario === "no-update") {
      emit("CHECK_NO_UPDATE", { details: { stage: "check", updatesAvailable: false } }, generation);
      return;
    }
    const route = Core.resolveInstallRoute({ downloadLocation: $("#download-location").value, installLocation: $("#install-location").value });
    if (!route.allowed) {
      emit("CHECK_FAILED", { code: route.code, details: { stage: "target_check", reason: "installed_application_in_sync_folder", safeAction: "move_with_supported_installer", pathIncluded: false } }, generation);
      return;
    }
    const targetVersion = scenario === "older-version" ? "supported current build (mock)" : "next (mock)";
    const packageIdentity = await makePackageIdentity(scenario, targetVersion);
    const packageDetails = {
      ...route,
      installLocation: $("#install-location").value,
      selectedDownloadLocation: $("#download-location").value
    };
    if (scenario === "disk" && $("#install-location").value !== "another-disk") {
      emit("CHECK_OK", { totalBytes: TOTAL_BYTES, packageIdentity, details: packageDetails }, generation);
      emit("DOWNLOAD_FAILED", { code: "UPDATE-DISK", details: { stage: "download", requiredBytes: TOTAL_BYTES, availableBytes: 1200000 } }, generation);
      return;
    }

    emit("CHECK_OK", { totalBytes: TOTAL_BYTES, packageIdentity, details: packageDetails }, generation);
    await sleep(180);
    await waitWhilePaused();
    if (scenario === "permission" && $("#install-location").value === "local") {
      emit("DOWNLOAD_PROGRESS", { receivedBytes: Math.floor(TOTAL_BYTES * 0.3) }, generation);
      emit("DOWNLOAD_FAILED", { code: "UPDATE-PERMISSION", details: { stage: "download", operation: "write mock package" } }, generation);
      return;
    }

    let received = state.receivedBytes;
    const chunk = Math.ceil(TOTAL_BYTES / 4);
    while (received < TOTAL_BYTES) {
      await sleep(180);
      await waitWhilePaused();
      received = Math.min(TOTAL_BYTES, received + chunk);
      emit("DOWNLOAD_PROGRESS", { receivedBytes: received }, generation);
      if ((scenario === "interrupted" || scenario === "stale") && attempt === 1 && received >= Math.floor(TOTAL_BYTES / 2)) {
        emit("DOWNLOAD_FAILED", { code: "UPDATE-NETWORK", details: { stage: "download", transport: "connection interrupted", resumable: true } }, generation);
        if (scenario === "stale") {
          const staleGeneration = generation;
          window.setTimeout(() => emit("DOWNLOAD_PROGRESS", { receivedBytes: TOTAL_BYTES }, staleGeneration), 1200);
        }
        return;
      }
      if (scenario === "network-tls" && attempt > 1 && received >= Math.floor(TOTAL_BYTES / 2)) break;
    }

    if (state.phase !== "downloading") return;
    emit("DOWNLOAD_PROGRESS", { receivedBytes: TOTAL_BYTES }, generation);
    await sleep(180);
    await waitWhilePaused();
    emit("VERIFY_START", {}, generation);
    await sleep(220);
    if (scenario === "integrity") {
      const actualSha256 = await digestText(`${packageIdentity.packageId}\u0000${targetVersion}\u0000corrupted-synthetic-payload`);
      emit("VERIFY_RESULT", { matches: false, details: { expectedSha256: packageIdentity.sha256, actualSha256, stage: "verify" } }, generation);
      return;
    }
    emit("VERIFY_RESULT", { matches: true, details: { digest: "synthetic mock digest", verified: true } }, generation);
    await sleep(220);
    if (scenario === "install-failure" || scenario === "rollback-failure") {
      emit("INSTALL_FAILED", { details: { stage: "install", reason: "simulated failure", installedVersionBefore: state.installedVersion } }, generation);
      await sleep(240);
      if (scenario === "rollback-failure") {
        emit("ROLLBACK_FAILED", { details: { stage: "rollback", reason: "simulated rollback failure", versionConfirmed: false } }, generation);
        return;
      }
      emit("ROLLBACK_DONE", { details: { rollback: "simulated", installedVersionChanged: false } }, generation);
      return;
    }
    emit("INSTALL_OK", { details: { install: "simulated", installedVersionChangedInMockOnly: true } }, generation);
  }

  $("#start-button").addEventListener("click", start);
  $("#retry-button").addEventListener("click", start);
  $("#pause-toggle").addEventListener("click", () => {
    const generation = state.generation;
    if (state.phase === "downloading") {
      transportPaused = true;
      emit("PAUSE", {}, generation);
      return;
    }
    if (state.phase === "paused") {
      transportPaused = false;
      emit("RESUME", {}, generation);
      resumeWaiters.forEach((resolve) => resolve());
      resumeWaiters = [];
    }
  });
  $("#theme-toggle").addEventListener("click", (event) => {
    const dark = document.documentElement.dataset.theme !== "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    event.currentTarget.setAttribute("aria-pressed", String(dark));
    event.currentTarget.textContent = dark ? "Светлая тема" : "Тёмная тема";
  });
  $("#zoom-toggle").addEventListener("click", (event) => {
    const zoomed = document.documentElement.classList.toggle("is-zoomed");
    event.currentTarget.setAttribute("aria-pressed", String(zoomed));
    event.currentTarget.textContent = zoomed ? "Обычный масштаб" : "Масштаб 200%";
  });
  $("#copy-details").addEventListener("click", async () => {
    try {
      let copied = false;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
          await navigator.clipboard.writeText(stateText.textContent);
          copied = true;
        } catch (error) {
          copied = false;
        }
      }
      if (!copied) {
        const buffer = document.createElement("textarea");
        buffer.value = stateText.textContent;
        buffer.setAttribute("readonly", "");
        buffer.className = "copy-buffer";
        document.body.appendChild(buffer);
        buffer.select();
        copied = document.execCommand("copy");
        buffer.remove();
      }
      if (!copied) throw new Error("clipboard unavailable");
      $("#copy-status").textContent = "Технические подробности скопированы.";
    } catch (error) {
      document.querySelector(".copy-buffer")?.remove();
      $("#copy-status").textContent = "Автокопирование недоступно. Выделите текст деталей вручную.";
    }
  });

  render();
})();
