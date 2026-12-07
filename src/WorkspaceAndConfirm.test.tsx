import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import { createFakeBackend, defaultTestApps } from "./test/fakeBackend";
import type { InstalledApp, TrackedInstallation } from "./types";

const sampleTrackedRecord: TrackedInstallation = {
  id: "tracked-obs-1",
  appName: "OBS Studio",
  installerPath: "C:\\Downloads\\OBS-Studio-Setup.exe",
  trackedAt: "2026-12-07T08:00:00.000Z",
  createdDirectories: ["C:\\Program Files\\obs-studio"],
  createdFiles: [
    "C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe",
    "C:\\Program Files\\obs-studio\\data\\obs.ini",
  ],
  createdRegistryKeys: ["HKLM\\SOFTWARE\\OBS Studio"],
  totalSizeBytes: 128 * 1024 * 1024,
};

describe("Uninstaller toolbar/inspector consolidation, sort indicators & destructive confirmations (#7)", () => {
  it("consolidates toolbar to list/global controls and makes inspector the single action center", async () => {
    const user = userEvent.setup();
    const appWithoutSilent: InstalledApp = {
      ...defaultTestApps[1],
      quietUninstallString: null,
    };
    const api = createFakeBackend({
      apps: [defaultTestApps[0], appWithoutSilent],
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    const toolbar = screen.getByTestId("uninstaller-toolbar");
    expect(within(toolbar).getByPlaceholderText(/搜索应用名称/)).toBeInTheDocument();
    expect(within(toolbar).getByTestId("app-list-status")).toHaveTextContent(/全部应用.*2/);
    expect(within(toolbar).getByRole("button", { name: /刷新/ })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: /深色|浅色/ })).toBeInTheDocument();

    expect(within(toolbar).queryByRole("button", { name: /卸载/ })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole("button", { name: /静默卸载/ })).not.toBeInTheDocument();
    expect(within(toolbar).queryByRole("button", { name: /扫描残留/ })).not.toBeInTheDocument();

    const inspector = screen.getByTestId("app-inspector");
    const primaryStandardBtn = within(inspector).getByRole("button", { name: /标准卸载/ });
    const secondarySilentBtn = within(inspector).getByRole("button", { name: /静默卸载/ });
    const secondaryScanBtn = within(inspector).getByRole("button", { name: /扫描残留/ });
    const dangerSection = within(inspector).getByTestId("inspector-danger-zone");
    const forceRemoveBtn = within(dangerSection).getByRole("button", { name: /强制移除/ });

    expect(primaryStandardBtn).toHaveClass("btn-primary");
    expect(secondarySilentBtn).not.toBeDisabled();
    expect(secondaryScanBtn).not.toBeDisabled();
    expect(forceRemoveBtn).not.toBeDisabled();

    await user.click(screen.getByText("Microsoft Visual Studio Code (User)"));
    await screen.findByRole("heading", { name: "Microsoft Visual Studio Code (User)" });
    expect(within(inspector).getByRole("button", { name: /静默卸载/ })).toBeDisabled();
  });

  it("displays ascending and descending sort direction indicators across all sortable columns", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend();

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    const nameHeader = screen.getByRole("columnheader", { name: /应用名称/ });
    const publisherHeader = screen.getByRole("columnheader", { name: /发行商/ });
    const versionHeader = screen.getByRole("columnheader", { name: /版本/ });
    const sizeHeader = screen.getByRole("columnheader", { name: /大小/ });
    const dateHeader = screen.getByRole("columnheader", { name: /安装日期/ });

    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    expect(within(nameHeader).getByTestId("sort-indicator-name")).toHaveAttribute(
      "data-direction",
      "asc"
    );
    expect(publisherHeader).toHaveAttribute("aria-sort", "none");
    expect(within(publisherHeader).getByTestId("sort-indicator-publisher")).toHaveAttribute(
      "data-direction",
      "none"
    );
    expect(sizeHeader).toHaveAttribute("aria-sort", "none");
    expect(within(sizeHeader).getByTestId("sort-indicator-estimatedSizeKb")).toHaveAttribute(
      "data-direction",
      "none"
    );
    expect(dateHeader).toHaveAttribute("aria-sort", "none");
    expect(within(dateHeader).getByTestId("sort-indicator-installDate")).toHaveAttribute(
      "data-direction",
      "none"
    );
    expect(versionHeader).not.toHaveAttribute("aria-sort");

    await user.click(within(nameHeader).getByRole("button"));
    expect(nameHeader).toHaveAttribute("aria-sort", "descending");
    expect(within(nameHeader).getByTestId("sort-indicator-name")).toHaveAttribute(
      "data-direction",
      "desc"
    );

    await user.click(within(publisherHeader).getByRole("button"));
    expect(publisherHeader).toHaveAttribute("aria-sort", "ascending");
    expect(nameHeader).toHaveAttribute("aria-sort", "none");
    await user.click(within(publisherHeader).getByRole("button"));
    expect(publisherHeader).toHaveAttribute("aria-sort", "descending");

    await user.click(within(sizeHeader).getByRole("button"));
    expect(sizeHeader).toHaveAttribute("aria-sort", "descending");
    expect(within(sizeHeader).getByTestId("sort-indicator-estimatedSizeKb")).toHaveAttribute(
      "data-direction",
      "desc"
    );
    await user.click(within(sizeHeader).getByRole("button"));
    expect(sizeHeader).toHaveAttribute("aria-sort", "ascending");

    await user.click(within(dateHeader).getByRole("button"));
    expect(dateHeader).toHaveAttribute("aria-sort", "descending");
    expect(within(dateHeader).getByTestId("sort-indicator-installDate")).toHaveAttribute(
      "data-direction",
      "desc"
    );
    await user.click(within(dateHeader).getByRole("button"));
    expect(dateHeader).toHaveAttribute("aria-sort", "ascending");
  });

  it("cancels Force Remove without calling backend when confirmation is dismissed", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend();

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /强制移除/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("7-Zip 24.09 (x64)");

    await user.click(within(dialog).getByRole("button", { name: /^取消$/ }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.forceRemoveApp).not.toHaveBeenCalled();
  });

  it("executes Force Remove and opens Leftover Scan after confirmation", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend();

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /强制移除/ }));
    const confirmDialog = await screen.findByRole("alertdialog");
    await user.click(within(confirmDialog).getByRole("button", { name: /确认强制移除/ }));

    expect(api.forceRemoveApp).toHaveBeenCalledWith(defaultTestApps[0].id);
    expect(await screen.findByText(/残留深度扫描向导/)).toBeInTheDocument();
  });

  it("surfaces an error toast when Force Remove fails", async () => {
    const user = userEvent.setup();
    const failingApi = createFakeBackend({
      overrides: {
        forceRemoveApp: vi.fn(async () => {
          throw new Error("Access denied");
        }),
      },
    });

    render(<App api={failingApi} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /强制移除/ }));
    const failDialog = await screen.findByRole("alertdialog");
    await user.click(within(failDialog).getByRole("button", { name: /确认强制移除/ }));

    const errorToast = await screen.findByRole("alert");
    expect(errorToast).toHaveAttribute("data-severity", "error");
    expect(errorToast).toHaveTextContent(/强制移除失败.*Access denied/);
  });

  it("cancels startup item deletion without calling backend when confirmation is dismissed", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend();

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });
    await user.click(screen.getByRole("button", { name: /启动项管理/ }));
    expect(await screen.findByText("Discord")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^删除$/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Discord");

    await user.click(within(dialog).getByRole("button", { name: /^取消$/ }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.deleteStartupItem).not.toHaveBeenCalled();
  });

  it("deletes a startup item after confirmation", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend();

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });
    await user.click(screen.getByRole("button", { name: /启动项管理/ }));
    await screen.findByText("Discord");

    await user.click(screen.getByRole("button", { name: /^删除$/ }));
    const confirmDialog = await screen.findByRole("alertdialog");
    await user.click(within(confirmDialog).getByRole("button", { name: /确认删除/ }));

    await waitFor(() => {
      expect(api.deleteStartupItem).toHaveBeenCalledWith("reg::HKCU::Run::Discord");
    });
    expect(screen.queryByText("Discord")).not.toBeInTheDocument();
  });

  it("surfaces an error toast when startup item deletion fails", async () => {
    const user = userEvent.setup();
    const failingApi = createFakeBackend({
      overrides: {
        deleteStartupItem: vi.fn(async () => {
          throw new Error("Registry key locked");
        }),
      },
    });

    render(<App api={failingApi} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });
    await user.click(screen.getByRole("button", { name: /启动项管理/ }));
    await screen.findByText("Discord");

    await user.click(screen.getByRole("button", { name: /^删除$/ }));
    const failDialog = await screen.findByRole("alertdialog");
    await user.click(within(failDialog).getByRole("button", { name: /确认删除/ }));

    const errorToast = await screen.findByRole("alert");
    expect(errorToast).toHaveAttribute("data-severity", "error");
    expect(errorToast).toHaveTextContent(/删除.*Registry key locked/);
  });

  it("cancels tracked installation rollback without calling backend when confirmation is dismissed", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend({
      trackedInstalls: [sampleTrackedRecord],
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });
    await user.click(screen.getByRole("button", { name: /安装跟踪器/ }));
    expect(await screen.findByText("OBS Studio")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /彻底回滚卸载/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("OBS Studio");

    await user.click(within(dialog).getByRole("button", { name: /^取消$/ }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.rollbackTrackedInstall).not.toHaveBeenCalled();
  });

  it("rolls back a tracked installation after confirmation", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend({
      trackedInstalls: [sampleTrackedRecord],
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });
    await user.click(screen.getByRole("button", { name: /安装跟踪器/ }));
    await screen.findByText("OBS Studio");

    await user.click(screen.getByRole("button", { name: /彻底回滚卸载/ }));
    const confirmDialog = await screen.findByRole("alertdialog");
    await user.click(within(confirmDialog).getByRole("button", { name: /确认回滚卸载/ }));

    await waitFor(() => {
      expect(api.rollbackTrackedInstall).toHaveBeenCalledWith("tracked-obs-1");
    });
    expect(screen.queryByText("OBS Studio")).not.toBeInTheDocument();
  });

  it("surfaces an error toast when tracked installation rollback fails", async () => {
    const user = userEvent.setup();
    const failingApi = createFakeBackend({
      trackedInstalls: [sampleTrackedRecord],
      overrides: {
        rollbackTrackedInstall: vi.fn(async () => {
          throw new Error("File in use");
        }),
      },
    });

    render(<App api={failingApi} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });
    await user.click(screen.getByRole("button", { name: /安装跟踪器/ }));
    await screen.findByText("OBS Studio");

    await user.click(screen.getByRole("button", { name: /彻底回滚卸载/ }));
    const failDialog = await screen.findByRole("alertdialog");
    await user.click(within(failDialog).getByRole("button", { name: /确认回滚卸载/ }));

    const errorToast = await screen.findByRole("alert");
    expect(errorToast).toHaveAttribute("data-severity", "error");
    expect(errorToast).toHaveTextContent(/回滚.*File in use/);
  });
});
