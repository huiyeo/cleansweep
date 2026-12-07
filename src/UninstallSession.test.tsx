import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { createFakeBackend, defaultTestApps } from "./test/fakeBackend";
import type { InstalledApp, UninstallResult } from "./types";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Uninstall Session waiting UI, Completion Gate polling & missing-command guidance (#6)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Guardrail: an active Uninstall Session must remain non-blocking across tabs while
  // preventing concurrent uninstalls of other applications.
  it("shows a non-blocking inline status banner while uninstalling, allows tab switching, and locks other apps", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<UninstallResult>();
    const api = createFakeBackend({
      overrides: {
        uninstallApp: vi.fn(() => deferred.promise),
      },
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /标准卸载/ }));

    const banner = await screen.findByTestId("uninstall-session-banner");
    expect(banner).toHaveTextContent("7-Zip 24.09 (x64)");
    expect(banner).toHaveTextContent(/正在卸载|正在运行/);

    // Navigation to other tabs must remain unlocked while the uninstaller runs.
    await user.click(screen.getByRole("button", { name: /启动项管理/ }));
    expect(await screen.findByText("Discord")).toBeInTheDocument();

    // Returning to the uninstaller workspace still shows the active session banner.
    await user.click(screen.getByRole("button", { name: /应用卸载器/ }));
    expect(screen.getByTestId("uninstall-session-banner")).toHaveTextContent("7-Zip 24.09 (x64)");

    // Selecting another app disables its uninstall triggers with a clear active-session hint.
    await user.click(screen.getByText("Microsoft Visual Studio Code (User)"));
    await screen.findByRole("heading", { name: "Microsoft Visual Studio Code (User)" });

    const inspectorStandardBtn = screen.getByRole("button", { name: /标准卸载/ });
    const toolbarStandardBtn = screen.getByRole("button", { name: /^卸载$/ });
    const toolbarQuietBtn = screen.getByRole("button", { name: /静默卸载/ });
    const forceRemoveBtn = screen.getByRole("button", { name: /强制移除/ });

    expect(inspectorStandardBtn).toBeDisabled();
    expect(toolbarStandardBtn).toBeDisabled();
    expect(toolbarQuietBtn).toBeDisabled();
    expect(forceRemoveBtn).toBeDisabled();
    expect(inspectorStandardBtn.getAttribute("title")).toMatch(/7-Zip 24\.09 \(x64\)/);
    expect(screen.getByTestId("session-lock-hint")).toHaveTextContent(/7-Zip 24\.09 \(x64\)/);

    // Finish the uninstall so no dangling promise remains.
    deferred.resolve({
      appId: defaultTestApps[0].id,
      appName: defaultTestApps[0].name,
      exitCode: 0,
      success: true,
      forced: false,
      completionGate: "confirmed_removed",
      message: "已完成 7-Zip 24.09 (x64) 标准卸载",
    });

    expect(await screen.findByText(/残留深度扫描向导/)).toBeInTheDocument();
  });

  // Guardrail: when the Completion Gate confirms removal, CleanSweep must refresh the
  // app list and automatically run and open the Leftover Scan modal.
  it("refreshes the app list and automatically opens Leftover Scan when Completion Gate confirms removal", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend();

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /静默卸载/ }));

    expect(await screen.findByText(/残留深度扫描向导/)).toBeInTheDocument();
    expect(api.uninstallApp).toHaveBeenCalledWith(defaultTestApps[0].id, true);
    expect(api.scanLeftovers).toHaveBeenCalledWith(
      expect.objectContaining({ id: defaultTestApps[0].id })
    );
    expect(api.listInstalledApps).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("uninstall-session-banner")).not.toBeInTheDocument();
  });

  // Guardrail: prevents destructive premature Leftover Scan popups when the Completion Gate
  // sees the app is still registered, and verifies 2-second polling auto-advances on removal.
  it("suppresses Leftover Scan when Completion Gate reports still_registered and auto-advances after 2-second polling confirms removal", async () => {
    vi.useFakeTimers();
    let stillRegistered = true;
    const checkAppInstalled = vi.fn(async () => stillRegistered);
    const api = createFakeBackend({
      overrides: {
        uninstallApp: vi.fn(async (appId: string): Promise<UninstallResult> => ({
          appId,
          appName: defaultTestApps[0].name,
          exitCode: 0,
          success: true,
          forced: false,
          completionGate: "still_registered",
          message: "卸载程序已退出，但 7-Zip 24.09 (x64) 仍在已安装列表中，正在等待卸载完成确认",
        })),
        checkAppInstalled,
      },
    });

    render(<App api={api} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("heading", { name: "7-Zip 24.09 (x64)" })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /标准卸载/ }));
      await Promise.resolve();
    });

    // Must NOT open Leftover Scan modal while still registered.
    expect(api.scanLeftovers).not.toHaveBeenCalled();
    expect(screen.queryByText(/残留深度扫描向导/)).not.toBeInTheDocument();

    // Waiting/confirmation UI must be visible with manual confirm and cancel controls.
    const banner = screen.getByTestId("uninstall-session-banner");
    expect(banner).toHaveTextContent("7-Zip 24.09 (x64)");
    expect(screen.getByRole("button", { name: /我已完成卸载，扫描残留/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^取消$/ })).toBeInTheDocument();

    // First 2-second poll: still registered -> stays in waiting state.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(checkAppInstalled).toHaveBeenCalledTimes(1);
    expect(checkAppInstalled).toHaveBeenCalledWith(defaultTestApps[0].id);
    expect(api.scanLeftovers).not.toHaveBeenCalled();
    expect(screen.queryByText(/残留深度扫描向导/)).not.toBeInTheDocument();

    // Second 2-second poll: still registered -> proves polling continues without short cutoff.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(checkAppInstalled).toHaveBeenCalledTimes(2);
    expect(api.scanLeftovers).not.toHaveBeenCalled();

    // Third 2-second poll: app disappears -> auto-advances to Leftover Scan.
    stillRegistered = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(checkAppInstalled).toHaveBeenCalledTimes(3);
    expect(api.scanLeftovers).toHaveBeenCalledWith(
      expect.objectContaining({ id: defaultTestApps[0].id })
    );
    expect(screen.getByText(/残留深度扫描向导/)).toBeInTheDocument();
    expect(screen.queryByTestId("uninstall-session-banner")).not.toBeInTheDocument();
  });

  // Guardrail: users must be able to manually confirm completion when an uninstaller
  // leaves a stale registry key behind, advancing cleanly into Leftover Scan.
  it("allows manual confirmation during Completion Gate wait to complete the session and open Leftover Scan", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend({
      overrides: {
        uninstallApp: vi.fn(async (appId: string): Promise<UninstallResult> => ({
          appId,
          appName: defaultTestApps[0].name,
          exitCode: 0,
          success: true,
          forced: false,
          completionGate: "still_registered",
          message: "卸载程序已退出，但应用仍在列表中",
        })),
        checkAppInstalled: vi.fn(async () => true),
      },
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /标准卸载/ }));
    await screen.findByRole("button", { name: /我已完成卸载，扫描残留/ });

    await user.click(screen.getByRole("button", { name: /我已完成卸载，扫描残留/ }));

    expect(api.completeUninstallSession).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/残留深度扫描向导/)).toBeInTheDocument();
    expect(api.scanLeftovers).toHaveBeenCalledWith(
      expect.objectContaining({ id: defaultTestApps[0].id })
    );
    expect(screen.queryByTestId("uninstall-session-banner")).not.toBeInTheDocument();
  });

  // Guardrail: cancelling a waiting Uninstall Session (e.g. after cancelling the native
  // wizard) must abort without scanning leftovers and unlock other apps.
  it("allows cancelling a waiting Uninstall Session without opening Leftover Scan", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend({
      overrides: {
        uninstallApp: vi.fn(async (appId: string): Promise<UninstallResult> => ({
          appId,
          appName: defaultTestApps[0].name,
          exitCode: 1602,
          success: false,
          forced: false,
          completionGate: "still_registered",
          message: "卸载程序已退出，但应用仍在列表中",
        })),
        checkAppInstalled: vi.fn(async () => true),
      },
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /标准卸载/ }));
    await screen.findByRole("button", { name: /^取消$/ });

    await user.click(screen.getByRole("button", { name: /^取消$/ }));

    await waitFor(() => {
      expect(api.cancelUninstallSession).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId("uninstall-session-banner")).not.toBeInTheDocument();
    expect(api.scanLeftovers).not.toHaveBeenCalled();
    expect(screen.queryByText(/残留深度扫描向导/)).not.toBeInTheDocument();

    // Uninstall triggers for other apps are unlocked again.
    await user.click(screen.getByText("Microsoft Visual Studio Code (User)"));
    expect(screen.getByRole("button", { name: /标准卸载/ })).not.toBeDisabled();
  });

  // Guardrail: apps lacking a native uninstall command must disable Standard Uninstall
  // with an explanatory tooltip and guide users toward Force Remove.
  it("disables Standard Uninstall with tooltip and Force Remove guidance when an app lacks an uninstall command", async () => {
    const appWithoutUninstallCmd: InstalledApp = {
      ...defaultTestApps[0],
      id: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\BrokenApp",
      name: "BrokenApp Legacy",
      uninstallString: null,
      quietUninstallString: null,
    };
    const api = createFakeBackend({
      apps: [appWithoutUninstallCmd],
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "BrokenApp Legacy" });

    const inspectorStandardBtn = screen.getByRole("button", { name: /标准卸载/ });
    const toolbarStandardBtn = screen.getByRole("button", { name: /^卸载$/ });
    const forceRemoveBtn = screen.getByRole("button", { name: /强制移除/ });

    expect(inspectorStandardBtn).toBeDisabled();
    expect(toolbarStandardBtn).toBeDisabled();
    expect(inspectorStandardBtn.getAttribute("title")).toMatch(/卸载命令|强制移除/);
    expect(toolbarStandardBtn.getAttribute("title")).toMatch(/卸载命令|强制移除/);
    expect(screen.getByTestId("missing-uninstall-guidance")).toHaveTextContent(/强制移除/);
    expect(forceRemoveBtn).not.toBeDisabled();
  });
});
