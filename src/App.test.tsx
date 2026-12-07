import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import indexHtml from "../index.html?raw";
import stylesCss from "./styles/index.css?raw";
import App from "./App";
import { createFakeBackend } from "./test/fakeBackend";

function stubSystemColorScheme(prefersDark: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query === "(prefers-color-scheme: dark)" ? prefersDark : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe("CleanSweep frontend foundation (#3)", () => {
  // Guardrail: verifies the top-level App mounts cleanly against the BackendApi seam
  // without requiring a Tauri runtime.
  it("loads and renders installed applications from the injected backend API double", async () => {
    stubSystemColorScheme(false);
    const api = createFakeBackend();

    render(<App api={api} />);

    expect(await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" })).toBeInTheDocument();
    expect(screen.getByText("Microsoft Visual Studio Code (User)")).toBeInTheDocument();
    expect(screen.getByText("已安装应用：2")).toBeInTheDocument();
    expect(api.listInstalledApps).toHaveBeenCalledTimes(1);
  });

  // Guardrail: first-launch theme must honor the OS prefers-color-scheme when no user
  // choice has been persisted yet.
  it("defaults to dark theme on first launch when the OS prefers dark color scheme", async () => {
    stubSystemColorScheme(true);
    const api = createFakeBackend();

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(screen.getByRole("button", { name: /浅色/ })).toBeInTheDocument();
  });

  // Guardrail: explicit theme selection must persist across reloads and override OS default.
  it("persists user theme selection to localStorage and restores it across remounts", async () => {
    stubSystemColorScheme(false);
    const user = userEvent.setup();
    const api = createFakeBackend();

    const { unmount } = render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    await user.click(screen.getByRole("button", { name: /深色/ }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    unmount();

    // Simulate reload while OS still prefers light mode
    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  // Guardrail: toast notifications must visually and semantically distinguish
  // success, warning, and error severities.
  it("displays distinct success, warning, and error severity toasts", async () => {
    stubSystemColorScheme(false);
    const user = userEvent.setup();

    // 1. Success toast (opening install folder)
    const successApi = createFakeBackend();
    const { unmount: unmountSuccess } = render(<App api={successApi} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /在资源管理器中打开/ }));
    const successToast = await screen.findByRole("status");
    expect(successToast).toHaveAttribute("data-severity", "success");
    expect(successToast).toHaveClass("toast-success");
    expect(successToast).toHaveTextContent("已请求打开安装目录");
    unmountSuccess();

    // 2. Warning toast (cancelling an active install tracking session)
    const warningApi = createFakeBackend({
      activeTrackingSession: {
        sessionId: "session-warn-1",
        appName: "SampleApp",
        installerPath: "C:\\Setup.exe",
        startedAt: "2026-12-07T00:00:00.000Z",
        watchPaths: ["C:\\Program Files"],
        baselineFsCount: 10,
        baselineRegCount: 5,
      },
    });
    const { unmount: unmountWarning } = render(<App api={warningApi} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /安装跟踪器/ }));
    await user.click(screen.getByRole("button", { name: /^取消$/ }));
    const warningToast = await screen.findByRole("alert");
    expect(warningToast).toHaveAttribute("data-severity", "warning");
    expect(warningToast).toHaveClass("toast-warning");
    expect(warningToast).toHaveTextContent("已取消当前安装追踪会话");
    unmountWarning();

    // 3. Error toast (backend failure when loading data)
    const errorApi = createFakeBackend({
      overrides: {
        listInstalledApps: vi.fn(async () => {
          throw new Error("Simulated backend failure");
        }),
      },
    });
    render(<App api={errorApi} />);
    const errorToast = await screen.findByRole("alert");
    await waitFor(() => {
      expect(errorToast).toHaveAttribute("data-severity", "error");
    });
    expect(errorToast).toHaveClass("toast-error");
    expect(errorToast).toHaveTextContent(/加载数据失败/);
  });

  // Guardrail: prevents accidental re-introduction of external Google Fonts CDN requests
  // in offline desktop builds.
  it("uses local system Fluent font stack without external Google Fonts CDN links", () => {
    expect(indexHtml).not.toMatch(/fonts\.googleapis\.com/i);
    expect(indexHtml).not.toMatch(/fonts\.gstatic\.com/i);
    expect(stylesCss).toMatch(/--font-sans:[^;]*Segoe UI Variable/i);
  });
});
