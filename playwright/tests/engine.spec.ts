import { test, expect, fixtureUrl } from './baseTest';

test.beforeEach(async ({ page }) => {
  await page.goto(fixtureUrl);
});

test('matches components by name', async ({ page }) => {
  await expect(page.locator('sightmap=ProductCard')).toHaveCount(3);
  await expect(page.locator('sightmap=AddToCartButton')).toHaveCount(3);
});

test('child components are scoped to their parent subtree', async ({ page }) => {
  // NavLink is a child of SiteHeader (selector `a`) — footer links must not match.
  await expect(page.locator('sightmap=NavLink')).toHaveCount(2);
});

test('selector alternatives fall through, first match wins', async ({ page }) => {
  // FooterNav's first selector matches nothing; the second (`footer nav`) does.
  await expect(page.locator('sightmap=FooterNav')).toHaveCount(1);
});

test('filters on an extracted attribute property', async ({ page }) => {
  const btn = page.locator('sightmap=AddToCartButton[sku="B2"]');
  await expect(btn).toHaveCount(1);
  await btn.click();
  await expect(page.locator('#log')).toHaveText('B2');
});

test('filters on a transformed property (first_dollar)', async ({ page }) => {
  await expect(page.locator('sightmap=ProductCard[price="$24.99"]')).toHaveCount(1);
});

test('descendant queries constrain by ancestor component', async ({ page }) => {
  await page.locator('sightmap=ProductCard[price="$24.99"] AddToCartButton').click();
  await expect(page.locator('#log')).toHaveText('B2');
});

test('prefix operator with case-insensitive flag', async ({ page }) => {
  await expect(page.locator('sightmap=ProductCard[brand^="weber" i]')).toHaveCount(2);
  await expect(page.locator('sightmap=ProductCard[brand^="weber"]')).toHaveCount(0);
});

test('substring operator', async ({ page }) => {
  await expect(page.locator('sightmap=ProductCard[title*="Prestige"]')).toHaveCount(1);
});

test('occurrence index (#N)', async ({ page }) => {
  await expect(page.locator('sightmap=NavLink#1')).toHaveText('Blog');
});

test('composes with built-in locator chaining', async ({ page }) => {
  await page.locator('sightmap=ProductCard').first().locator('sightmap=AddToCartButton').click();
  await expect(page.locator('#log')).toHaveText('A1');
});

test('unknown component matches nothing', async ({ page }) => {
  await expect(page.locator('sightmap=NoSuchComponent')).toHaveCount(0);
});

test('predicate on an undeclared property matches nothing', async ({ page }) => {
  await expect(page.locator('sightmap=ProductCard[nope="x"]')).toHaveCount(0);
});
