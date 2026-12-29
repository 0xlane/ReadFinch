import { t } from "../shared/i18n";
import type { ShortcutError } from "../shared/api";
import {
  normalizeShortcut,
  shortcutIdentity,
  type ShortcutBinding,
} from "../shared/shortcuts";

type ShortcutApi = {
  register(key: string, callback: () => void): boolean;
  unregister(key: string): void;
};
export class ShortcutRegistry {
  private registered = new Map<string, { key: string; callback: () => void }>();
  constructor(
    private api: ShortcutApi,
    private invoke: (id: string) => void,
    private platform: string,
  ) {}
  update(bindings: ShortcutBinding[]) {
    const desired = new Map(
      bindings.map((binding) => [binding.id, normalizeShortcut(binding.key)]),
    );
    for (const [id, value] of this.registered) {
      if (desired.get(id) !== value.key) {
        this.api.unregister(value.key);
        this.registered.delete(id);
      }
    }
    const seen = new Map<string, string>();
    const errors: ShortcutError[] = [];
    for (const binding of bindings) {
      const failed = (message: string) =>
        errors.push({ id: binding.id, key: binding.key, message });
      const key = desired.get(binding.id)!;
      const identity = shortcutIdentity(key, this.platform);
      if (seen.has(identity)) {
        failed(
          t("「{0}」与「{1}」的快捷键冲突", binding.label, seen.get(identity)),
        );
        continue;
      }
      seen.set(identity, binding.label);
      if (this.registered.has(binding.id)) continue;
      const callback = () => this.invoke(binding.id);
      try {
        if (!this.api.register(key, callback)) {
          failed(t("此组合键不可用或已被其他应用占用。"));
          continue;
        }
        this.registered.set(binding.id, { key, callback });
      } catch {
        failed(t("系统无法注册此快捷键。"));
      }
    }
    return errors;
  }
  // Used only by the development integration harness to exercise the very
  // callback installed with the OS, without claiming a physical key press.
  triggerForTest(id: string) {
    this.registered.get(id)?.callback();
  }
}
export class ShortcutRepeatGuard {
  private previous = "";
  private time = -Infinity;
  accept(id: string, now = Date.now()) {
    const repeat = id === this.previous && now - this.time < 900;
    this.previous = id;
    this.time = now;
    return !repeat;
  }
}
