// The two views of the projects on the dashboard (SPEC.md §6): the deck (the
// sliding row of covers) and the grid. The pick is kept in a cookie, so the
// server draws the picked view and the page never switches views after it
// loads. The deck until a pick.
export type ProjectsView = "deck" | "grid";
export const PROJECTS_VIEW_COOKIE = "unitos-projects-view";

export const projectsViewOf = (value: string | undefined): ProjectsView => (value === "grid" ? "grid" : "deck");

/** Keeps the pick for a year, in this browser. */
export function rememberProjectsView(view: ProjectsView) {
  document.cookie = `${PROJECTS_VIEW_COOKIE}=${view}; path=/; max-age=31536000; samesite=lax`;
}
