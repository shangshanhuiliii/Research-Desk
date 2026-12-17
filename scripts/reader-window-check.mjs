// Follow a real workspace control into its reader tab and back.
export async function openReader(control, action = "click") {
  const [reader] = await Promise.all([control.page().waitForEvent("popup"), control[action]()]);
  await reader.locator(".rd-title").waitFor();
  return reader;
}

export async function backToDesk(reader) {
  await Promise.all([
    reader.waitForEvent("close"),
    reader.getByRole("button", { name: "返回工作台", exact: true }).click(),
  ]);
}
