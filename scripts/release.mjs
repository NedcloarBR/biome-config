#!/usr/bin/env node
/**
 * Releases the package when there are releasable commits since the last tag.
 * Run by hand through the Release workflow.
 *
 * The bump comes from Conventional Commits, read through git-cliff with the
 * same parsers that write the changelog: a breaking change is major, `feat`
 * is minor, `fix` / `perf` / a security fix is patch. Anything else — docs,
 * refactors, tests, chores — is recorded in the next changelog but does not
 * cause a release on its own. `--bump` overrides the computed level.
 *
 * The release itself is `release-it`, unchanged: it bumps, writes the
 * changelog, commits, tags, publishes and creates the GitHub release.
 *
 * Usage: node scripts/release.mjs [--bump <auto|patch|minor|major>] [--publish [--dry-run]]
 *   (no flag)   print what would be released; touches nothing
 *   --bump      force a level instead of reading it from the commits
 *   --publish   release for real — what the Release workflow runs
 *   --dry-run   with --publish, run release-it in dry-run mode
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

const RELEASING_GROUPS = new Set(["Features", "Bug Fixes", "Performance", "Security"]);
const BUMP_ORDER = ["patch", "minor", "major"];
const publish = process.argv.includes("--publish");
const dryRun = process.argv.includes("--dry-run");
const forced = readForcedBump();

function readForcedBump() {
	const index = process.argv.indexOf("--bump");
	const value = index === -1 ? "auto" : (process.argv[index + 1] ?? "").trim();
	if (value === "auto" || value === "") return undefined;
	if (!BUMP_ORDER.includes(value)) {
		console.error(`Unknown bump "${value}". Use auto, ${BUMP_ORDER.join(", ")}.`);
		process.exit(1);
	}
	return value;
}

function run(command, args) {
	return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

/** `<!-- 00 -->Features` -> `Features` */
function groupName(group) {
	return group.replace(/<!--.*?-->/g, "").trim();
}

/** What one commit asks for: `major`, `minor`, `patch`, or nothing. */
function levelOf(commit) {
	if (commit.breaking) return "major";
	const group = groupName(commit.group);
	if (group === "Features") return "minor";
	return RELEASING_GROUPS.has(group) ? "patch" : undefined;
}

function highest(levels) {
	let bump;
	for (const level of levels) {
		if (level && BUMP_ORDER.indexOf(level) > BUMP_ORDER.indexOf(bump ?? "")) bump = level;
	}
	return bump;
}

function increment(version, bump) {
	const [major, minor, patch] = version.split("-")[0].split(".").map(Number);
	if (bump === "major") return `${major + 1}.0.0`;
	if (bump === "minor") return `${major}.${minor + 1}.0`;
	return `${major}.${minor}.${patch + 1}`;
}

function plan() {
	const manifest = JSON.parse(readFileSync("package.json", "utf8"));
	const context = run("git", ["cliff", "--unreleased", "--context", "--config", "cliff.toml"]);
	const commits = JSON.parse(context)
		.flatMap((release) => release.commits)
		.map((commit) => ({
			id: commit.id.slice(0, 7),
			header: commit.raw_message.split("\n")[0],
			level: levelOf(commit)
		}));
	const bump = forced ?? highest(commits.map((commit) => commit.level));
	return {
		name: manifest.name,
		current: manifest.version,
		bump,
		next: bump ? increment(manifest.version, bump) : undefined,
		commits
	};
}

function summarize(markdown) {
	if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
}

function annotate(text) {
	if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Release plan::${text}`);
}

function planMarkdown(release, mode) {
	const row = release.next
		? `| \`${release.name}\` | ${release.current} | **${release.next}** | ${release.bump}${forced ? " (forced)" : ""} |`
		: `| \`${release.name}\` | ${release.current} | — | nothing to release |`;
	const lines = release.commits.map(
		(commit) => `- \`${commit.id}\` ${commit.header}${commit.level ? ` — **${commit.level}**` : ""}`
	);
	return [
		`## Release plan — ${mode}`,
		"",
		"| Package | Now | Next | Bump |",
		"|---|---|---|---|",
		row,
		"",
		lines.length ? `<details><summary>${lines.length} commit(s)</summary>\n\n${lines.join("\n")}\n\n</details>` : ""
	].join("\n");
}

const mode = !publish ? "plan only" : dryRun ? "dry run, nothing is published" : "publishing";
const release = plan();
const line = release.next
	? `${release.name}: ${release.current} -> ${release.next} (${release.bump}${forced ? ", forced" : ""})`
	: `${release.name}: nothing to release`;

console.log(`\nRelease plan (${mode})\n\n  ${line}`);
for (const commit of release.commits.filter((c) => c.level)) {
	console.log(`      ${commit.id} ${commit.header} [${commit.level}]`);
}
console.log("");
annotate(line);
summarize(planMarkdown(release, mode));

if (publish && release.next) {
	const args = ["release-it", release.next, "--ci", "--npm.skipChecks"];
	if (dryRun) args.push("--dry-run");
	execFileSync("yarn", args, { stdio: "inherit" });
	summarize(
		`### ${dryRun ? "Dry run finished — nothing was published" : "Published"}\n\n- \`${release.name}\` ${release.next}`
	);
}
