import { execFileSync } from "node:child_process";
import type { NextConfig } from "next";

/**
 * 빌드 이름 = 커밋. 같은 코드를 다시 빌드하면 일정이 달라진 파일만 바뀌게 한다 (docs/specs/schedule-auto-refresh.md).
 * git 정보가 없는 곳에서는 null — Next 가 임의 이름을 붙인다.
 */
function commitBuildId(): string | null {
  try {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  generateBuildId: commitBuildId,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
