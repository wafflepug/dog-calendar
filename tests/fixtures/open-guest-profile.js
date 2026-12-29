async function openGuestProfile(tile) {
  await tile.click();
  const preview = tile.page().locator('.palz-guest-preview[open]');
  if (await preview.count()) {
    await preview.getByRole('button', {name:'View profile'}).click();
    await preview.waitFor({state:'detached'});
  }
}

module.exports = {openGuestProfile};
