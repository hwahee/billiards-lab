/**
 * Registers the `ours` merge driver that `.gitattributes` names for `README.md`, so a downstream
 * keeps its own README when it merges the boilerplate (run by `prepare`, i.e. `bun install`).
 *
 * Only downstream clones get it. The boilerplate itself merges README changes between its own
 * branches all the time, and the driver would silently drop one side. Without the driver git
 * falls back to its normal merge, so the attribute is harmless here.
 */
const BOILERPLATE = /[/:]hwahee\/boilerplate(\.git)?$/;

const git = (...args: string[]) => Bun.spawnSync(['git', ...args], { stderr: 'ignore' });

const origin = git('remote', 'get-url', 'origin');
if (origin.exitCode === 0 && !BOILERPLATE.test(origin.stdout.toString().trim())) {
  git('config', 'merge.ours.driver', 'true');
}
