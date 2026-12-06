// Replace the cafe menu with an item export from the cinema POS (CSV).
//
//   npx tsx scripts/import-menu.ts <export.csv>                 preview only, changes nothing
//   npx tsx scripts/import-menu.ts <export.csv> --apply         save a backup, then replace the menu
//   ... --no-keep-details    do not reuse old photos/descriptions for items with the same name
//   ... --backup <file>      where to save the backup (default: menu-backup-<time>.json)
//
// Uses DATABASE_URL from the environment or .env.local. The same import is in Admin › Menu.

import { existsSync, readFileSync, writeFileSync } from "node:fs";

function loadEnvFile(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
  }
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--backup");
  const apply = args.includes("--apply");
  const keepDetails = !args.includes("--no-keep-details");
  const backupIndex = args.indexOf("--backup");
  const backupPath = backupIndex >= 0 ? args[backupIndex + 1] : `menu-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  if (!file || (backupIndex >= 0 && !backupPath)) {
    console.error("Usage: npx tsx scripts/import-menu.ts <export.csv> [--apply] [--no-keep-details] [--backup <file>]");
    process.exit(2);
  }
  loadEnvFile(".env.local");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set (environment or .env.local).");

  const { importMenuSheet, MenuSheetError } = await import("../src/lib/menuImportDb");
  const { loadAdminFoodMenu } = await import("../src/lib/foodMenuDb");
  const csv = readFileSync(file, "utf8");

  let plan;
  try {
    plan = await importMenuSheet(csv, { keepDetails, apply: false });
  } catch (error) {
    if (error instanceof MenuSheetError) {
      console.error("The file has problems; nothing was changed:\n" + error.problems.map((problem) => `  - ${problem}`).join("\n"));
      process.exit(1);
    }
    throw error;
  }

  const rupees = (paise: number) => `Rs ${(paise / 100).toFixed(2).replace(/\.00$/, "")}`;
  console.log(`Deletes ${plan.removed.products} products and ${plan.removed.categories} categories.`);
  console.log(`Stations: ${plan.stations.map((station) => `${station.name}${station.isNew ? " (new)" : ""}`).join(", ") || "none"}`);
  console.log(`Categories: ${plan.categories.map((category) => category.name).join(", ")}`);
  console.log(`Products (${plan.products.length}):`);
  for (const product of plan.products) {
    console.log(`  ${product.name.padEnd(28)} ${product.category.padEnd(10)} ${(product.station ?? "-").padEnd(10)} ` +
      `${product.itemType.padEnd(8)} ${rupees(product.pricePaise).padStart(8)}${product.keptDetails ? "  keeps old photo" : ""}`);
  }
  for (const warning of plan.warnings) console.log(`Note: ${warning}`);

  if (!apply) {
    console.log("\nPreview only. Run again with --apply to replace the menu.");
    return;
  }
  writeFileSync(backupPath, JSON.stringify({ savedAt: new Date().toISOString(), ...(await loadAdminFoodMenu()) }, null, 2));
  console.log(`\nBackup of the current menu: ${backupPath}`);
  await importMenuSheet(csv, { keepDetails, apply: true });
  console.log("Menu replaced.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
