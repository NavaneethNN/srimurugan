import { revalidatePath } from "next/cache";

/**
 * Marks the home page (Now Showing, Coming Soon) for a rebuild on its next visit, so admin
 * changes appear at once instead of within a minute. A failure here must never turn a saved
 * change into an error for the admin, so it is only logged.
 */
export function refreshPublicPages() {
  try {
    revalidatePath("/");
  } catch (error) {
    console.error("Could not refresh the home page cache", error instanceof Error ? error.name : "UnknownError");
  }
}
