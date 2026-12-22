import { ActivatedRouteSnapshot, Router } from '@angular/router';
import { MENU } from '../constant/menu';

/**
 * The features the open page belongs to: its menu entry's, and any route
 * on the way down that names one in `data.feature`. A refusal for one of
 * these means the page itself cannot work, so the error interceptor takes
 * the person to the dashboard and says why; any other refusal was a
 * background read and stays quiet.
 */
export function openPageFeatures(router: Router): ReadonlySet<string> {
  const found = new Set<string>();
  const top = router.url.split(/[?#]/)[0].split('/')[1];
  const entry = MENU.find((item) => item.route === top);
  if (entry?.feature) found.add(entry.feature);
  let node: ActivatedRouteSnapshot | null = router.routerState.snapshot.root;
  while (node) {
    const feature: unknown = node.data?.['feature'];
    if (typeof feature === 'string') found.add(feature);
    node = node.firstChild;
  }
  return found;
}
