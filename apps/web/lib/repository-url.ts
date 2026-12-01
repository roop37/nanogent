import { z } from "zod";

export const repoUrlMessage = "Use a public HTTPS repository on GitHub, GitLab, or Bitbucket.";
export const publicRepoUrl = z
  .url()
  .max(2048)
  .refine((value) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    return (
      url.protocol === "https:" &&
      ["github.com", "gitlab.com", "bitbucket.org"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      /^\/[\w.-]+(?:\/[\w.-]+)+\/?$/.test(url.pathname)
    );
  }, repoUrlMessage);
