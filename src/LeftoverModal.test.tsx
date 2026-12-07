import { useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import { LeftoverModal } from "./components/LeftoverModal";
import { createFakeBackend, defaultTestApps } from "./test/fakeBackend";
import type { CleanupReport, LeftoverItem } from "./types";

const richLeftovers: LeftoverItem[] = [
  {
    id: "fs-dir-safe",
    path: "C:\\Program Files\\7-Zip",
    kind: "directory",
    sizeBytes: 2 * 1024 * 1024,
    risk: "safe",
    reason: "与应用名称或安装目录完全匹配",
    selectedByDefault: true,
  },
  {
    id: "fs-file-moderate",
    path: "C:\\Users\\Tester\\AppData\\Roaming\\7-Zip\\config.ini",
    kind: "file",
    sizeBytes: 512 * 1024,
    risk: "moderate",
    reason: "名称包含完整应用标识",
    selectedByDefault: true,
  },
  {
    id: "fs-shortcut-review",
    path: "C:\\Users\\Tester\\Desktop\\7-Zip Shortcut.lnk",
    kind: "shortcut",
    sizeBytes: 4 * 1024,
    risk: "review",
    reason: "匹配到关联关键词，建议人工确认",
    selectedByDefault: false,
  },
  {
    id: "reg-key-safe",
    path: "HKCU\\SOFTWARE\\7-Zip",
    kind: "registry_key",
    sizeBytes: 0,
    risk: "safe",
    reason: "与应用名称完全匹配的注册表键",
    selectedByDefault: true,
  },
  {
    id: "reg-key-review",
    path: "HKCU\\SOFTWARE\\Igor Pavlov",
    kind: "registry_key",
    sizeBytes: 0,
    risk: "review",
    reason: "匹配到发行商目录，请确认无其他同厂商软件",
    selectedByDefault: false,
  },
];

describe("Leftover Scan modal bulk selection, category filtering, sync & cleanup lock (#8)", () => {
  // Guardrail: users must be able to toggle Select All, Recommended Only, and Deselect All
  // without manually clicking every checkbox, and Clean must receive the exact selection.
  it("supports Select All, Recommended Only, and Deselect All bulk selection controls", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend({
      overrides: {
        scanLeftovers: vi.fn(async () => richLeftovers),
      },
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /扫描残留/ }));
    const dialog = await screen.findByRole("dialog", { name: /残留深度扫描向导/ });

    // Initial selection matches selectedByDefault (3 of 5 items).
    expect(within(dialog).getByTestId("leftover-selection-summary")).toHaveTextContent(
      /已选 3 \/ 5 项/
    );

    // Select All checks all 5 items (including review-risk items).
    await user.click(within(dialog).getByRole("button", { name: /^全选$/ }));
    expect(within(dialog).getByTestId("leftover-selection-summary")).toHaveTextContent(
      /已选 5 \/ 5 项/
    );
    for (const checkbox of within(dialog).getAllByRole("checkbox")) {
      expect(checkbox).toBeChecked();
    }

    // Deselect All clears all selections and disables the clean action.
    await user.click(within(dialog).getByRole("button", { name: /^取消全选$/ }));
    expect(within(dialog).getByTestId("leftover-selection-summary")).toHaveTextContent(
      /已选 0 \/ 5 项/
    );
    expect(within(dialog).getByRole("button", { name: /立即清理所选项/ })).toBeDisabled();

    // Recommended Only re-selects safe + moderate items (3 of 5) while excluding review items.
    await user.click(within(dialog).getByRole("button", { name: /^仅选推荐项$/ }));
    expect(within(dialog).getByTestId("leftover-selection-summary")).toHaveTextContent(
      /已选 3 \/ 5 项/
    );

    await user.click(within(dialog).getByRole("button", { name: /立即清理所选项/ }));
    await waitFor(() => {
      expect(api.cleanLeftovers).toHaveBeenCalledTimes(1);
    });
    const cleanedIds = (api.cleanLeftovers as ReturnType<typeof vi.fn>).mock.calls[0][0].map(
      (i: LeftoverItem) => i.id
    );
    expect(cleanedIds).toEqual(["fs-dir-safe", "fs-file-moderate", "reg-key-safe"]);
  });

  // Guardrail: filtering by Filesystem or Registry must only narrow displayed rows while
  // keeping users aware of the total selected count across all categories.
  it("filters displayed leftovers by All, Filesystem, and Registry while preserving total selected awareness", async () => {
    const user = userEvent.setup();
    const api = createFakeBackend({
      overrides: {
        scanLeftovers: vi.fn(async () => richLeftovers),
      },
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: "7-Zip 24.09 (x64)" });

    await user.click(screen.getByRole("button", { name: /扫描残留/ }));
    const dialog = await screen.findByRole("dialog", { name: /残留深度扫描向导/ });

    const allTab = within(dialog).getByRole("tab", { name: /全部.*5/ });
    const fsTab = within(dialog).getByRole("tab", { name: /文件系统.*3/ });
    const regTab = within(dialog).getByRole("tab", { name: /注册表.*2/ });

    expect(allTab).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(5);

    // Switch to Filesystem filter: 3 filesystem items visible, total selected still shows 3 / 5.
    await user.click(fsTab);
    expect(fsTab).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(3);
    expect(within(dialog).getByText("C:\\Program Files\\7-Zip")).toBeInTheDocument();
    expect(within(dialog).queryByText("HKCU\\SOFTWARE\\7-Zip")).not.toBeInTheDocument();
    expect(within(dialog).getByTestId("leftover-selection-summary")).toHaveTextContent(
      /已选 3 \/ 5 项/
    );

    // Switch to Registry filter: 2 registry keys visible, toggling one updates total selected to 4 / 5.
    await user.click(regTab);
    expect(regTab).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(2);
    expect(within(dialog).getByText("HKCU\\SOFTWARE\\7-Zip")).toBeInTheDocument();
    expect(within(dialog).queryByText("C:\\Program Files\\7-Zip")).not.toBeInTheDocument();

    await user.click(within(dialog).getByText("HKCU\\SOFTWARE\\Igor Pavlov"));
    expect(within(dialog).getByTestId("leftover-selection-summary")).toHaveTextContent(
      /已选 4 \/ 5 项/
    );

    // Switching back to All shows all 5 items with the updated selection preserved.
    await user.click(allTab);
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(5);
    expect(within(dialog).getByTestId("leftover-selection-summary")).toHaveTextContent(
      /已选 4 \/ 5 项/
    );
  });

  // Guardrail: if the modal remains mounted and receives a new set of leftover candidates,
  // selection state must reset cleanly to the new candidates' defaults instead of keeping stale IDs.
  it("synchronizes selection state cleanly whenever leftover candidates update while open", async () => {
    const user = userEvent.setup();
    const nextCandidates: LeftoverItem[] = [
      {
        id: "new-fs-1",
        path: "C:\\ProgramData\\VSCodeCache",
        kind: "directory",
        sizeBytes: 4096,
        risk: "safe",
        reason: "残留缓存目录",
        selectedByDefault: true,
      },
      {
        id: "new-reg-1",
        path: "HKCU\\SOFTWARE\\VSCodeOld",
        kind: "registry_key",
        sizeBytes: 0,
        risk: "review",
        reason: "疑似旧版配置",
        selectedByDefault: false,
      },
    ];

    const Harness = () => {
      const [items, setItems] = useState<LeftoverItem[]>(richLeftovers);
      return (
        <div>
          <button type="button" onClick={() => setItems(nextCandidates)}>
            更新候选列表
          </button>
          <LeftoverModal
            appName="TestApp"
            items={items}
            cleaning={false}
            report={null}
            onClean={vi.fn()}
            onClose={vi.fn()}
          />
        </div>
      );
    };

    render(<Harness />);
    const dialog = screen.getByRole("dialog", { name: /残留深度扫描向导/ });

    // Mutate selection & filter before updating candidates.
    await user.click(within(dialog).getByRole("button", { name: /^全选$/ }));
    await user.click(within(dialog).getByRole("tab", { name: /注册表/ }));
    expect(within(dialog).getByTestId("leftover-selection-summary")).toHaveTextContent(
      /已选 5 \/ 5 项/
    );

    // Push a new candidate list while modal stays open.
    await user.click(screen.getByRole("button", { name: "更新候选列表" }));

    expect(within(dialog).getByRole("tab", { name: /全部.*2/ })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(within(dialog).getByTestId("leftover-selection-summary")).toHaveTextContent(
      /已选 1 \/ 2 项/
    );
    const checkboxes = within(dialog).getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).not.toBeChecked();
  });

  // Guardrail: accidental dismissal via backdrop click, close button, cancel button, or Escape
  // must be blocked while leftover cleanup is executing, then re-enabled once the report renders.
  it("blocks backdrop and close dismissal while cleanup is running and re-enables them after report", async () => {
    const user = userEvent.setup();
    let resolveCleanup!: (report: CleanupReport) => void;
    const cleanupPromise = new Promise<CleanupReport>((resolve) => {
      resolveCleanup = resolve;
    });

    const api = createFakeBackend({
      overrides: {
        scanLeftovers: vi.fn(async () => richLeftovers.slice(0, 2)),
        cleanLeftovers: vi.fn(() => cleanupPromise),
      },
    });

    render(<App api={api} />);
    await screen.findByRole("heading", { name: defaultTestApps[0].name });

    await user.click(screen.getByRole("button", { name: /扫描残留/ }));
    const dialog = await screen.findByRole("dialog", { name: /残留深度扫描向导/ });
    const backdrop = screen.getByTestId("leftover-modal-backdrop");

    // Start cleanup.
    await user.click(within(dialog).getByRole("button", { name: /立即清理所选项/ }));
    expect(await within(dialog).findByRole("button", { name: /正在清理/ })).toBeDisabled();

    // Backdrop click, close button, cancel button, and Escape must all be blocked while cleaning.
    expect(within(dialog).getByRole("button", { name: "关闭" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: /^取消$/ })).toBeDisabled();

    await user.click(backdrop);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: /残留深度扫描向导/ })).toBeInTheDocument();

    // Resolve cleanup and verify the report appears and dismissal works again.
    resolveCleanup({
      removedCount: 2,
      freedBytes: 2560 * 1024,
      failures: [],
    });

    expect(await within(dialog).findByText("清理完成")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "关闭" })).not.toBeDisabled();

    // Backdrop click now closes the modal cleanly.
    await user.click(backdrop);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: /残留深度扫描向导/ })).not.toBeInTheDocument();
    });
  });
});
