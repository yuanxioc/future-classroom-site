import { execFileSync } from "node:child_process";
import process from "node:process";

main();

function main() {
  run(process.execPath, ["scripts/update-week.mjs"]);

  ensureGitRepo();
  run("git", ["add", "data/week.json"]);

  const staged = output("git", ["diff", "--cached", "--name-only"]).trim();
  if (!staged) {
    console.log("data/week.json 没有变化，不创建提交。");
    return;
  }

  const timestamp = new Date().toISOString().replace("T", " ").slice(0, 16);
  run("git", ["commit", "-m", `Update classroom data ${timestamp}`]);
  run("git", ["push"]);
}

function ensureGitRepo() {
  try {
    output("git", ["rev-parse", "--is-inside-work-tree"]);
  } catch (_) {
    throw new Error("当前目录还不是 Git 仓库。请先 git init、添加 GitHub remote，并完成首次提交。");
  }
}

function run(command, args) {
  execFileSync(command, args, { stdio: "inherit" });
}

function output(command, args) {
  return execFileSync(command, args, { encoding: "utf8" });
}
