import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApi, sessionEnded, type Answer, type Api, type Failure, type SessionData } from './api.ts';
import type { Ctx } from './context.ts';
import { dir, label, localName, t, type Lang } from './i18n.ts';
import { leaveGuard } from './leave.ts';
import { failureMessage } from './messages.ts';
import { connectivity } from './offline.ts';
import { NAVIGATION, appOf, itemIsVisible, itemIsWritable, menuGroups, visibleNavigation, type NavItem } from './navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from './route.ts';
import { storeLang, storedLang, tokenStore, type StorageLike } from './session.ts';
import { defaultFacility, facilitiesWritable, itemsWritable, suppliersWritable, toViewer, transferPricesWritable } from './viewer.ts';
import { FacilitiesList } from './screens/FacilitiesList.tsx';
import { FacilityDetail } from './screens/FacilityDetail.tsx';
import { FacilityCreate, FacilityEdit } from './screens/FacilityForm.tsx';
import { ItemDetail } from './screens/ItemDetail.tsx';
import { ItemCreate, ItemEdit } from './screens/ItemForm.tsx';
import { ItemImport } from './screens/ItemImport.tsx';
import { ItemPrices } from './screens/ItemPrices.tsx';
import { ItemsList } from './screens/ItemsList.tsx';
import { SignIn } from './screens/SignIn.tsx';
import { useRefreshTick } from './screens/useRefresh.tsx';
import { AppSwitcher, AppTabs } from './screens/AppBar.tsx';
import { Icon } from './screens/Icon.tsx';
import { Launcher } from './screens/Launcher.tsx';
import { PEEK_MIN_WIDTH, peekList } from './peek.ts';
import { PeekPanel } from './screens/Peek.tsx';
import { HelpPage, HelpPanel } from './screens/Help.tsx';
import { Settings } from './screens/Settings.tsx';
import { settingsFor } from './settings.ts';
import { helpChapters, helpFor } from './help.ts';
import { HELP } from './help-content.ts';
import { SupplierContact } from './screens/SupplierContact.tsx';
import { SupplierDetail } from './screens/SupplierDetail.tsx';
import { SupplierCreate, SupplierEdit } from './screens/SupplierForm.tsx';
import { SupplierImport } from './screens/SupplierImport.tsx';
import { SuppliersList } from './screens/SuppliersList.tsx';
import { TransferPricesList } from './screens/TransferPricesList.tsx';
import { StockList } from './screens/StockList.tsx';
import { StockItem } from './screens/StockItem.tsx';
import { StockDecisionPage } from './screens/StockDecision.tsx';
import { StockAdjust, StockCount } from './screens/StockEntry.tsx';
import { StockOpening } from './screens/StockOpening.tsx';
import { StockAlertItem, StockAlertsList } from './screens/StockAlerts.tsx';
import { CostingItem, CostingList } from './screens/Costing.tsx';
import { PurchaseLimits, PurchaseOrderNew, PurchaseOrderPage, PurchaseOrdersList } from './screens/PurchaseOrders.tsx';
import { purchaseRights } from './purchase-orders.ts';
import { orderingRights } from './ordering-setup.ts';
import { SourceItem, SourcesList } from './screens/ReplenishmentSources.tsx';
import { CutoffFacility, CutoffsList } from './screens/OrderCutoffs.tsx';
import { ParBranch, ParItem, ParLevels } from './screens/ParLevels.tsx';
import { BranchOrderNew, BranchOrderPage, BranchOrdersList } from './screens/BranchOrders.tsx';
import { branchOrderRights, orderPlace } from './branch-orders.ts';
import { BranchOrderReports } from './screens/BranchOrderReports.tsx';
import { reportPlace } from './branch-order-reports.ts';
import { productionPlace, productionRights } from './production.ts';
import { BatchNew, BatchPage, BatchesList, ProductionPlan, RecipeItem, RecipesList } from './screens/Production.tsx';
import { tillSalesRights } from './till-sales.ts';
import { lazywaitRights, signInReturnHash } from './lazywait.ts';
import { supplierInvoiceRights } from './supplier-invoices.ts';
import { InvoiceNew, InvoicePage, InvoicesList } from './screens/SupplierInvoices.tsx';
import { BillsToInvoice, InvoiceOnBill } from './screens/InvoiceOnBill.tsx';
import { paymentRequestRights } from './payment-requests.ts';
import { pettyCashRights } from './petty-cash.ts';
import { maintenanceRights } from './maintenance.ts';
import { deliveryRights } from './deliveries.ts';
import { JobNew, JobPage, JobsList, MyJobs } from './screens/Maintenance.tsx';
import { ScheduleNew, SchedulePage, SchedulesList } from './screens/MaintenanceSchedules.tsx';
import { LicenseNew, LicensePage, LicensesList } from './screens/MaintenanceLicenses.tsx';
import { AssetNew, AssetPage, AssetsList } from './screens/MaintenanceAssets.tsx';
import { MaintenanceCosts } from './screens/MaintenanceCosts.tsx';
import { DeliveryBoard, DriverPerformance, DriverRoutes, MyDeliveries, PickingSheet } from './screens/Deliveries.tsx';
import { ChangeNew, ChangePage, ChangesList } from './screens/PaymentChanges.tsx';
import { StatementNew, StatementPage, StatementsList } from './screens/SupplierStatements.tsx';
import { RecurringList, RecurringNew, RecurringPage } from './screens/RecurringPayments.tsx';
import { ExpenseAlerts, PaymentReminders, PaymentsDashboard } from './screens/PaymentsDashboard.tsx';
import { SecondApprovalPage } from './screens/SecondApproval.tsx';
import { ChartOfAccounts } from './screens/ChartOfAccounts.tsx';
import { GeneralLedger } from './screens/GeneralLedger.tsx';
import { Journals } from './screens/Journals.tsx';
import { MonthClose } from './screens/MonthClose.tsx';
import { BooksCheck } from './screens/BooksCheck.tsx';
import { BooksDashboard } from './screens/BooksDashboard.tsx';
import { FixedAssets } from './screens/FixedAssets.tsx';
import { Customers } from './screens/Customers.tsx';
import { BankReconciliation } from './screens/BankReconciliation.tsx';
import { AuditorExport } from './screens/AuditorExport.tsx';
import { Staff } from './screens/Staff.tsx';
import { Schedules } from './screens/Schedules.tsx';
import { Scheduling } from './screens/Scheduling.tsx';
import { FinancialStatements } from './screens/FinancialStatements.tsx';
import { ProfitPlan } from './screens/ProfitPlan.tsx';
import { VatReturns } from './screens/VatReturns.tsx';
import { PurchaseBudgets } from './screens/PurchaseBudgets.tsx';
import { PayablesCalendar } from './screens/PayablesCalendar.tsx';
import { SpendLists } from './screens/SpendLists.tsx';
import { Budgets } from './screens/Budgets.tsx';
import { PettyCashBoxPage, PettyCashList } from './screens/PettyCash.tsx';
import { RequestNew, RequestPage, RequestsList } from './screens/PaymentRequests.tsx';
import { TillProducts, TillSalesImport, TillSalesReport } from './screens/TillSales.tsx';
import { LazywaitBranches, LazywaitConnection } from './screens/Lazywait.tsx';
import { cashPurchaseRights } from './cash-purchases.ts';
import { CashPurchaseNew, CashPurchasePage, CashPurchasesList, StockDay } from './screens/CashPurchases.tsx';
import { ChangeLog } from './screens/ChangeLog.tsx';
import { RoleNew, RolePage, RolesList } from './screens/Roles.tsx';
import { CapabilitiesList, CapabilityPage } from './screens/Capabilities.tsx';
import { capabilitiesRights } from './capabilities.ts';
import { PeopleList, PersonPage } from './screens/People.tsx';
import { rolesRights } from './roles.ts';
import { changeLogSources, type ChangeLogSource } from './change-log.ts';
import { SUPPLYING_TYPES } from './ordering-setup.ts';
import { STOCK_FACILITY_TYPES } from './stock.ts';
import { holdsOverride, stockMovesHere, stockWritable, workingFacility } from './stock.ts';
import { badge, bellVisible } from './notifications.ts';
import { Notifications } from './screens/Notifications.tsx';
import { Home } from './screens/Home.tsx';
import { BranchClosings } from './screens/BranchClosings.tsx';
import { BranchTransfers } from './screens/BranchTransfers.tsx';
import { BranchUsage } from './screens/BranchUsage.tsx';
import { ConversationScreen, MessageNew, MessagesList } from './screens/Messages.tsx';
import { TeamPage, TeamsList } from './screens/Teams.tsx';
import { AskNew, AskPage, AsksList } from './screens/Requests.tsx';
import { messageRights, teamRights } from './messaging.ts';
import { askHref, requestRights } from './requests.ts';
import { calendarRights } from './calendar.ts';
import { CalendarEntryPage, CalendarList, CalendarNew } from './screens/Calendar.tsx';
import { seesClosings, seesTransfers, seesUsage } from './branch-stock.ts';
import { ScreenSearch } from './screens/ScreenSearch.tsx';
import { entriesFor, opensScreenSearch, recentStore, screenEntries, visit } from './screen-search.ts';
import { alreadySo, canStarMore, preferenceWrites, signedInLanguage, withStar } from './preferences.ts';
import { uuidv7 } from './ids.ts';
import { FailureNotice, Loading, Notice } from './screens/ui.tsx';
import mark from './assets/brand/mark.svg';
import markDark from './assets/brand/mark-dark.svg';

/**
 * The console: sign-in, then the shell — menu, facility, language — around the screen
 * the URL hash names.
 *
 * The menu comes from the session's viewer (erp.viewer(), 0015): capability state and
 * permission at the facility being worked at (navigation.ts). It is NOT A CONTROL. Every
 * route the screens call asks erp.assert_permitted() itself (CAP-P04).
 */

const ITEMS: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'items')!;
const SUPPLIERS: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'suppliers')!;
const TRANSFER_PRICES: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'transfer_prices')!;
const FACILITIES: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'facilities')!;
const STOCK: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'current_stock')!;
const STOCK_ALERTS: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'stock_alerts')!;
const COSTING: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'costing')!;
const PURCHASE_ORDERS: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'purchase_orders')!;
const PURCHASE_LIMITS: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'purchase_limits')!;
const ORDERING = {
  sources: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'replenishment_sources')!,
  cutoffs: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'order_cutoffs')!,
  pars: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'par_levels')!,
};
const BRANCH_ORDERS: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'branch_orders')!;
const BRANCH_ORDER_REPORTS: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'branch_order_reports')!;
const PRODUCTION: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'production')!;
const TILL_SALES: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'till_sales')!;
const LAZYWAIT: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'lazywait')!;
const CASH = {
  purchases: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'cash_purchases')!,
  day: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'stock_day')!,
};
const SUPPLIER_INVOICES: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'supplier_invoices')!;
const PAYMENT_REQUESTS: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'payment_requests')!;
const PETTY_CASH_ENTRY: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'petty_cash')!;
const MAINTENANCE = {
  jobs: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'maintenance')!,
  work: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'my_jobs')!,
};
const DELIVERY_ENTRIES = {
  routes: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'deliveries')!,
  mine: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'my_deliveries')!,
};
const CHANGE_LOG: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'change_log')!;
const SETTINGS_ENTRY: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'settings')!;
const HELP_ENTRY: NavItem = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'help')!;

function storage(kind: 'sessionStorage' | 'localStorage'): StorageLike | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

const FUNCTIONS_URL: string = import.meta.env.VITE_ERP_FUNCTIONS_URL ?? 'http://127.0.0.1:54321/functions/v1';

export function App() {
  const tokens = useMemo(() => tokenStore(storage('sessionStorage')), []);
  const prefs = useMemo(() => storage('localStorage'), []);
  const api: Api = useMemo(() => createApi({ base: FUNCTIONS_URL, fetch: (u, i) => window.fetch(u, i), token: tokens.get }), [tokens]);

  const [lang, setLang] = useState<Lang>(() => storedLang(prefs));
  const [token, setToken] = useState<string | null>(() => tokens.get());
  const [session, setSession] = useState<SessionData | null>(null);
  /** undefined until the person's default is known; null is the organisation as a whole. */
  const [facilityId, setFacilityId] = useState<string | null | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Back from Lazywait's sign-in, the tab opens the page that finishes it (lazywait.ts).
  const [route, setRoute] = useState<Route>(() =>
    parseRoute(signInReturnHash(window.location.search, storage('sessionStorage')) ?? window.location.hash));
  /** A notice for the screen it was addressed to, shown there once. */
  const [arrival, setArrival] = useState<{ hash: string; text: string } | null>(null);
  // Read through a ref so onFailure stays one function: depending on the language made
  // every toggle reload the item page and discard any open form (found in review).
  const langRef = useRef(lang);
  langRef.current = lang;
  // Every way out of a screen asks first while a form holds unsaved lines (leave.ts).
  const guard = useMemo(() => leaveGuard(() => window.confirm(t(langRef.current, 'leave_unsaved'))), []);
  const shownHash = useRef(window.location.hash);
  const reverting = useRef(false);
  /** The bell's unread count, and a counter that asks for it again (notifications.ts). */
  const [unread, setUnread] = useState(0);
  const [bellAsk, setBellAsk] = useState(0);
  const [bellPage, setBellPage] = useState(0);
  /** Who locked the console, so the sign-in asks only their PIN (lock()). */
  const [lockedNumber, setLockedNumber] = useState<string | null>(null);
  /** The screen search (Ctrl K) and the person's recent screens in this browser (screen-search.ts). */
  const [searchOpen, setSearchOpen] = useState(false);
  const [recent, setRecent] = useState<readonly string[]>([]);
  /** The person's favourite screens, kept on them (preferences.ts); and a counter that reads them again. */
  const [favourites, setFavourites] = useState<readonly string[]>([]);
  const [prefsAsk, setPrefsAsk] = useState(0);
  const [starring, setStarring] = useState<string | null>(null);
  /** Whether the how-to guide is open beside the screen (help.ts). */
  const [helpOpen, setHelpOpen] = useState(false);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  /** Whether the window is wide enough to show a record beside its list (peek.ts). */
  const [wide, setWide] = useState(() => window.matchMedia(`(min-width: ${PEEK_MIN_WIDTH}px)`).matches);
  useEffect(() => {
    const query = window.matchMedia(`(min-width: ${PEEK_MIN_WIDTH}px)`);
    const changed = () => setWide(query.matches);
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, []);
  // A list kept beside a record (peek.ts) is not read again while the record is changed in the
  // panel; so a save there marks it, and closing the record then draws the list afresh, as
  // opening the record without the panel always did. A save anywhere else changes nothing.
  const peekShown = peekList(route, wide ? PEEK_MIN_WIDTH : 0) !== null;
  const peekShownNow = useRef(peekShown);
  peekShownNow.current = peekShown;
  const savedInPeek = useRef(false);
  const [listEpoch, setListEpoch] = useState(0);
  const wroteInPeek = useCallback(() => { if (peekShownNow.current) savedInPeek.current = true; }, []);
  useEffect(() => {
    if (peekShown || !savedInPeek.current) return;
    savedInPeek.current = false;
    setListEpoch((n) => n + 1);
  }, [peekShown]);
  /** Changes still out, so a slower read cannot undo them; and whether the last one failed. */
  const prefWrites = useMemo(() => preferenceWrites(), []);
  const [prefFailed, setPrefFailed] = useState(false);
  /** Whether the browser has a connection, for the notice every screen shows without one (offline.ts). */
  const link = useMemo(() => connectivity(window), []);
  const [online, setOnline] = useState(() => link.online());
  useEffect(() => link.subscribe(setOnline), [link]);
  /** Asks for the session again, on the person's Try again; never on its own (offline.ts). */
  const [sessionAsk, setSessionAsk] = useState(0);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir(lang);
    document.title = t(lang, 'app_title');
    storeLang(prefs, lang);
  }, [lang, prefs]);

  useEffect(() => {
    const onHash = () => {
      // The hash put back after a refused leave changes nothing.
      if (reverting.current) {
        reverting.current = false;
        return;
      }
      if (!guard.allows()) {
        reverting.current = true;
        window.location.replace(`${window.location.pathname}${window.location.search}${shownHash.current || '#'}`);
        return;
      }
      shownHash.current = window.location.hash;
      setRoute(parseRoute(window.location.hash));
    };
    // Closing the tab or reloading asks too; returnValue for the browsers that still read it.
    const onUnload = (e: BeforeUnloadEvent) => {
      if (guard.clean()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [guard]);

  // A notice lives on the screen it was addressed to; leaving that screen ends it.
  useEffect(() => {
    setArrival((a) => (a !== null && a.hash !== formatRoute(route) ? null : a));
  }, [route]);

  const signedOut = useCallback((why: string | null) => {
    tokens.clear();
    setToken(null);
    setSession(null);
    setFacilityId(undefined);
    setNotice(why);
  }, [tokens]);

  /** A session that has ended signs the person out, with the reason; nothing else is handled. */
  const onFailure = useCallback((f: Failure): boolean => {
    if (!sessionEnded(f)) return false;
    signedOut(failureMessage(langRef.current, f).text);
    return true;
  }, [signedOut]);

  // The viewer, for the session's person at the facility worked at. The first call, made
  // before the facility is known, answers where they may work; the default is then
  // chosen from it.
  useEffect(() => {
    if (token === null) return;
    let live = true;
    void api.session(facilityId ?? null).then((answer) => {
      if (!live) return;
      if (!answer.ok) {
        if (!onFailure(answer)) setFailure(answer);
        return;
      }
      setFailure(null);
      if (facilityId === undefined) {
        const chosen = defaultFacility(answer.value.viewer);
        if (chosen !== null) {
          setFacilityId(chosen);
          return;
        }
        setFacilityId(null);
      }
      setSession(answer.value);
    });
    return () => {
      live = false;
    };
  }, [api, token, facilityId, onFailure, sessionAsk]);

  // The bell's count, read on the person's doing (the shell opening, another facility,
  // another screen, a mark, coming back to the tab) and on the refresh tick. Every request
  // moves the session's idle clock, so a console open in front stays signed in to the 12-hour
  // limit, as the owner chose (decision 5); Lock ends it at once.
  const ready = session !== null && facilityId !== undefined && session.viewer.facility_id === facilityId;
  const seesBell = ready && bellVisible(toViewer(session.viewer));
  // The one timer (screens/useRefresh.tsx): the bell, the home and the waiting lists read again
  // on it, every 20 seconds, while the tab is in front and nobody is typing (owner decision 5).
  const refreshTick = useRefreshTick(ready);
  useEffect(() => {
    if (!seesBell) {
      setUnread(0);
      return;
    }
    let live = true;
    void api.unreadNotifications(facilityId ?? null).then((answer) => {
      if (!live) return;
      if (answer.ok) setUnread(answer.value);
      else onFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, seesBell, facilityId, route, bellAsk, refreshTick, onFailure]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      setBellAsk((n) => n + 1);
      setBellPage((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // Ctrl K (⌘ K) opens the screen search once the shell is shown; the search is the menu's.
  const shellShown = ready;
  useEffect(() => {
    if (!shellShown) {
      setSearchOpen(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (!opensScreenSearch(e)) return;
      e.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shellShown]);

  // Each menu screen opened goes to the front of the person's recent screens.
  const recents = useMemo(() => (session === null ? null : recentStore(prefs, session.person_id)), [prefs, session?.person_id]);
  const visitedId = ready ? navIdOf(route) : null;
  const visitedVisible = ready && visitedId !== null
    && screenEntries(visibleNavigation(NAVIGATION, toViewer(session.viewer)), seesBell).some((e) => e.id === visitedId);
  useEffect(() => {
    if (recents === null) return;
    const kept = recents.read();
    const next = visitedVisible && visitedId !== null ? visit(kept, visitedId) : kept;
    if (next.join() !== kept.join()) recents.write(next);
    setRecent(next);
  }, [recents, visitedId, visitedVisible]);

  // The person's own language and favourites, read once they are signed in, and again after a
  // star that did not land. Their saved language wins over this browser's (ADR-0043).
  useEffect(() => {
    if (token === null) {
      setFavourites([]);
      return;
    }
    let live = true;
    const mark = prefWrites.mark();
    void api.myPreferences().then((answer) => {
      if (!live || !prefWrites.applies(mark)) return;
      if (!answer.ok) {
        onFailure(answer);
        return;
      }
      setFavourites(answer.value.favourites);
      setLang((l) => signedInLanguage(answer.value.language, l));
    });
    return () => {
      live = false;
    };
  }, [api, token, prefsAsk, onFailure, prefWrites]);

  /**
   * A preference change answered. A refusal saying it was already so is nothing wrong; any
   * other failure is said, and the saved preferences are read again once nothing is out.
   */
  const preferenceAnswered = (answer: Answer<unknown>) => {
    if (!answer.ok && !onFailure(answer) && !alreadySo(answer)) setPrefFailed(true);
    if (prefWrites.end()) setPrefsAsk((n) => n + 1);
  };

  /** Signed in, a change of language is saved on the person; on the sign-in page, in this browser only. */
  const toggleLang = () => {
    const next: Lang = langRef.current === 'ar' ? 'en' : 'ar';
    setLang(next);
    if (token === null) return;
    setPrefFailed(false);
    prefWrites.begin();
    void api.saveLanguage(uuidv7(), next).then(preferenceAnswered);
  };

  /** A screen starred or unstarred on the person, shown at once and read again if it did not land. */
  const toggleStar = (id: string) => {
    const starred = !favourites.includes(id);
    if (starred && !canStarMore(favourites)) return;
    setStarring(id);
    setPrefFailed(false);
    setFavourites((f) => withStar(f, id, starred));
    prefWrites.begin();
    void api.starScreen(id, uuidv7(), starred).then((answer) => {
      setStarring(null);
      preferenceAnswered(answer);
    });
  };
  const offlineNotice = online ? null : <Notice tone="info" text={t(lang, 'offline_notice')} />;

  /**
   * Forgets the token first, then tells the server. Waiting for the server first left a
   * shared machine signed in for as long as a hung connection lasted (found in review).
   * If the request is lost the session still ends on the server, at 30 minutes idle.
   */
  function signOut() {
    if (!guard.allows()) return;
    const token = tokens.get();
    signedOut(null);
    window.location.hash = '';
    if (token !== null) void api.signOut(token);
  }

  /**
   * Lock (owner decision 5, paired with the screens that refresh themselves): ends the session
   * at once, as Sign out does, but keeps the page and the employee number, so whoever locked
   * comes back to where they were with their PIN alone. Nothing is kept but the number.
   */
  function lock(number: string) {
    if (!guard.allows()) return;
    const token = tokens.get();
    signedOut(t(lang, 'locked_notice'));
    setLockedNumber(number);
    if (token !== null) void api.signOut(token);
  }

  if (token === null) {
    return (
      <SignIn
        key={lockedNumber ?? ''}
        lockedNumber={lockedNumber}
        api={api}
        lang={lang}
        notice={notice}
        offlineNotice={offlineNotice}
        onToggleLang={toggleLang}
        onSignedIn={(tk) => {
          setLockedNumber(null);
          tokens.set(tk);
          setNotice(null);
          setToken(tk);
        }}
      />
    );
  }

  if (session === null || facilityId === undefined || session.viewer.facility_id !== facilityId) {
    return (
      <main className="centered">
        {offlineNotice}
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
        {failure ? (
          <button type="button" onClick={() => {
            setFailure(null);
            setSessionAsk((n) => n + 1);
          }}>{t(lang, 'try_again')}</button>
        ) : null}
        {failure ? <button type="button" onClick={() => signOut()}>{t(lang, 'sign_out')}</button> : null}
      </main>
    );
  }

  const data = session.viewer;
  const viewer = toViewer(data);
  const place = orderPlace(facilityId, workingFacility(data.facilities, facilityId));
  const reportsFrom = reportPlace(facilityId, workingFacility(data.facilities, facilityId));
  const producesAt = productionPlace(facilityId, workingFacility(data.facilities, facilityId));
  const ctx: Ctx = {
    api,
    lang,
    data,
    viewer,
    facilityId,
    writable: itemsWritable(viewer, facilityId, (v) => itemIsWritable(ITEMS, v)),
    suppliersWritable: suppliersWritable(viewer, facilityId, (v) => itemIsWritable(SUPPLIERS, v)),
    seesSuppliers: itemIsVisible(SUPPLIERS, viewer),
    transferPricesWritable: transferPricesWritable(viewer, facilityId, (v) => itemIsWritable(TRANSFER_PRICES, v)),
    // The entry asks for read on items as well (navigation.ts, alsoReads), as 0018's reads do.
    seesTransferPrices: itemIsVisible(TRANSFER_PRICES, viewer),
    facilitiesWritable: facilitiesWritable(viewer, facilityId, (v) => itemIsWritable(FACILITIES, v)),
    seesFacilities: itemIsVisible(FACILITIES, viewer),
    // The masters' inverse: stock changes only AT a warehouse or a factory, where 0020 asks.
    stockWritable: stockMovesHere(workingFacility(data.facilities, facilityId), viewer, (v) => itemIsWritable(STOCK, v)),
    stockOverride: holdsOverride(viewer, workingFacility(data.facilities, facilityId)),
    seesStock: itemIsVisible(STOCK, viewer),
    // As stock: minimums change only AT a warehouse or a factory, where 0022 asks, and only
    // for one who may also read the list the change is made from.
    stockAlertsWritable: itemIsVisible(STOCK_ALERTS, viewer)
      && stockWritable(workingFacility(data.facilities, facilityId), viewer, (v) => itemIsWritable(STOCK_ALERTS, v)),
    seesStockAlerts: itemIsVisible(STOCK_ALERTS, viewer),
    // A value is read at a warehouse or factory, or organisation-wide (reportPlace); a cost is
    // set only AT a warehouse or factory, as stock moves, by one who may read the values (0033).
    seesCosting: itemIsVisible(COSTING, viewer),
    costingWritable: itemIsVisible(COSTING, viewer)
      && stockWritable(workingFacility(data.facilities, facilityId), viewer, (v) => itemIsWritable(COSTING, v)),
    // As stock: orders are read and changed only AT a warehouse or a factory, where 0023 asks.
    seesPurchaseOrders: itemIsVisible(PURCHASE_ORDERS, viewer),
    seesPurchaseLimits: itemIsVisible(PURCHASE_LIMITS, viewer),
    purchase: purchaseRights(workingFacility(data.facilities, facilityId), viewer, PURCHASE_ORDERS, itemIsVisible),
    // Sources organisation-wide, as the masters; a cut-off at its own facility, as a limit; a
    // par from the facility that supplies it, or organisation-wide (0024, O5).
    ordering: orderingRights(facilityId, workingFacility(data.facilities, facilityId), viewer, ORDERING, itemIsVisible, itemIsWritable),
    // An order has two sides: read and acted on at its branch, at its supplier, or organisation-wide (0026).
    orderPlace: place,
    branchOrders: branchOrderRights(place, viewer, BRANCH_ORDERS, itemIsVisible),
    // Read at a warehouse or factory, or organisation-wide; never at a branch or an office (0027, R3).
    reportPlace: reportsFrom,
    holdsBranchOrderReports: itemIsVisible(BRANCH_ORDER_REPORTS, viewer),
    // Recipes at a factory or organisation-wide; batches only at a factory (0028, ADR-0036 §6).
    productionPlace: producesAt,
    production: productionRights(producesAt, viewer, PRODUCTION, itemIsVisible),
    // Organisation-wide only: every 0031 route asks with no facility (ADR-0039 §6).
    tillSales: tillSalesRights(facilityId, viewer, TILL_SALES, itemIsVisible, itemIsWritable,
      itemIsVisible(ITEMS, viewer), itemIsVisible(BRANCH_ORDER_REPORTS, viewer)),
    // Organisation-wide only, and the administrator's (0120, L4).
    lazywait: lazywaitRights(facilityId, viewer, LAZYWAIT, itemIsVisible, itemIsWritable),
    // As stock: cash purchases and the day's sheet only AT a warehouse or a factory, where 0034 asks.
    cashPurchases: cashPurchaseRights(workingFacility(data.facilities, facilityId), viewer, CASH, itemIsVisible),
    // Organisation-wide only: every 0050 route asks its rights with no facility (ADR-0060 F4).
    supplierInvoices: supplierInvoiceRights(facilityId, viewer, SUPPLIER_INVOICES, itemIsVisible),
    paymentRequests: paymentRequestRights(facilityId, viewer, PAYMENT_REQUESTS, itemIsVisible),
    // A box at a facility, its keeper's there; finance's organisation-wide, with payment requests (0220).
    pettyCash: pettyCashRights(facilityId, viewer, PETTY_CASH_ENTRY, itemIsVisible,
      paymentRequestRights(facilityId, viewer, PAYMENT_REQUESTS, itemIsVisible)),
    // A problem is reported AT a facility; given out, closed and worked organisation-wide too (0100).
    maintenance: maintenanceRights(facilityId, viewer, MAINTENANCE, itemIsVisible),
    // The board at a warehouse or factory, or organisation-wide; a driver's own stops anywhere (0080).
    deliveries: deliveryRights(viewer, DELIVERY_ENTRIES, itemIsVisible),
    navigate: (r, notice) => {
      setArrival(notice === undefined ? null : { hash: formatRoute(r), text: notice });
      // A form's own way out after a save asks nothing; only a real change of hash uses the pass.
      if (formatRoute(r) !== (window.location.hash || '#')) guard.bypassOnce();
      window.location.hash = formatRoute(r);
    },
    seesBell,
    refreshBell: () => setBellAsk((n) => n + 1),
    bellPage,
    refreshTick,
    saved: wroteInPeek,
    workAt: (id, r) => {
      if (!guard.allows()) return false;
      if (formatRoute(r) !== (window.location.hash || '#')) guard.bypassOnce();
      window.location.hash = formatRoute(r);
      if (id !== facilityId) {
        setSession(null);
        setFacilityId(id);
      }
      return true;
    },
    setLeaveGuard: guard.set,
    mayLeave: () => guard.allows(),
    onFailure,
  };
  const groups = visibleNavigation(NAVIGATION, viewer);
  const current = navIdOf(route);
  const screens = screenEntries(groups, seesBell);
  const starredScreens = entriesFor(favourites, screens);
  const currentScreen = screens.find((e) => e.id === current);
  const person = localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar })
    || data.person.employee_number;

  const apps = menuGroups(NAVIGATION, viewer);
  const navId = current ?? (route.screen === 'unknown' ? route.id : null);
  const currentApp = route.screen === 'home' ? null : appOf(apps, navId);
  const here = data.facilities.find((f) => f.facility_id === facilityId);
  const placeName = here === undefined ? t(lang, 'org_wide') : localName(lang, here);
  // A record opened from its list, on a wide window, is shown beside that list (peek.ts): the
  // list stays where it is in the tree, so it keeps its search, filters and place.
  const peekOf = peekList(route, wide ? PEEK_MIN_WIDTH : 0);
  const screen = <Screen key={listEpoch} ctx={ctx} route={peekOf ?? route} itemsVisible={itemIsVisible(ITEMS, viewer)} anyVisible={groups.length > 0} />;
  const topic = helpFor(HELP, navId === null && route.screen !== 'home' ? 'none' : navId);
  const helpTitle = navId === null ? t(lang, 'home') : (currentScreen !== undefined ? label(lang, currentScreen.labelKey) : '');
  const peek = peekOf === null ? null : (
    <PeekPanel lang={lang} closeHash={formatRoute(peekOf)}>
      <Screen key={formatRoute(route)} ctx={ctx} route={route} itemsVisible={itemIsVisible(ITEMS, viewer)} anyVisible={groups.length > 0} />
    </PeekPanel>
  );

  return (
    <div className={`shell${peek === null ? '' : ' peek-open'}${helpOpen && topic !== null ? ' help-open' : ''}`}>
      {/* The bar at the top of every screen and the application's tabs under it (Spicy Meal merge
          plan, Phase A, owner answer 1, 2026-12-17): there is no sidebar on any screen size. */}
      <header className="hud">
        <a className="hud-logo" href="#" aria-current={route.screen === 'home' ? 'page' : undefined} title={t(lang, 'home')}>
          <span className="hud-mark">
            <picture>
              <source srcSet={markDark} media="(prefers-color-scheme: dark)" />
              <img src={mark} alt="" width={22} height={23} />
            </picture>
          </span>
          <span className="hud-word">{t(lang, 'app_title')}</span>
          <span className="visually-hidden">{t(lang, 'home')}</span>
        </a>
        <AppSwitcher lang={lang} groups={apps} current={currentApp} />
        <span className="hud-gap" />
        <label className="hud-facility">
          <span className="visually-hidden">{t(lang, 'facility')}</span>
          <select
            value={facilityId ?? ''}
            title={t(lang, 'facility')}
            onChange={(e) => {
              if (!guard.allows()) return;
              setSession(null);
              setFacilityId(e.target.value === '' ? null : e.target.value);
            }}
          >
            {data.org_wide ? <option value="">{t(lang, 'org_wide')}</option> : null}
            {data.facilities.map((f) => (
              <option key={f.facility_id} value={f.facility_id}>{f.code} — {localName(lang, f)}</option>
            ))}
          </select>
        </label>
        <button type="button" className="hud-search" onClick={() => setSearchOpen(true)}
                aria-keyshortcuts="Control+K Meta+K" title="Ctrl K">
          <Icon name="search" /> <span>{t(lang, 'finder_open')}</span> <kbd aria-hidden="true">Ctrl K</kbd>
        </button>
        <div className="hud-tools">
          {seesBell ? (
            <a className="hud-btn bell" href="#notifications" aria-label={t(lang, 'bell_label', { n: unread })}
               aria-current={current === 'notifications' ? 'page' : undefined}
               onClick={() => {
                 // Already there, the hash does not change: the click itself asks afresh.
                 if (current !== 'notifications') return;
                 setBellAsk((n) => n + 1);
                 setBellPage((n) => n + 1);
               }}>
              <Icon name="bell" />
              {badge(unread) !== '' ? <span className="badge" aria-hidden="true">{badge(unread)}</span> : null}
            </a>
          ) : null}
          {topic !== null ? (
            <button type="button" className="hud-btn hud-help" aria-pressed={helpOpen} onClick={() => setHelpOpen((o) => !o)}
                    title={t(lang, 'help_open')} aria-label={t(lang, 'help_open')}>
              <Icon name="help" />
            </button>
          ) : null}
          <button type="button" className="hud-btn hud-lang" onClick={toggleLang} title={t(lang, 'language')}>
            <Icon name="globe" /><span>{t(lang, 'language')}</span>
          </button>
          <span className="hud-me" title={person}><Icon name="user" /><span className="hud-me-n">{person}</span></span>
          <button type="button" className="hud-btn hud-lock" onClick={() => lock(data.person.employee_number)}
                  title={t(lang, 'lock_hint')} aria-label={t(lang, 'lock')}>
            <Icon name="lock" /><span>{t(lang, 'lock')}</span>
          </button>
          <button type="button" className="hud-btn hud-out" onClick={() => signOut()} title={t(lang, 'sign_out')}>
            <Icon name="out" /><span>{t(lang, 'sign_out')}</span>
          </button>
        </div>
      </header>
      {currentApp !== null ? <AppTabs lang={lang} app={currentApp} navId={navId} hash={formatRoute(route)} /> : null}
      <main className="main content">
        {offlineNotice}
        {viewer.preview ? <p role="status">{t(lang, 'preview_read_only')}</p> : null}
        {currentScreen !== undefined ? (
          <button type="button" className="favourite-toggle link" aria-pressed={favourites.includes(currentScreen.id)}
                  disabled={starring === currentScreen.id || (!favourites.includes(currentScreen.id) && !canStarMore(favourites))}
                  title={!favourites.includes(currentScreen.id) && !canStarMore(favourites) ? t(lang, 'favourite_full') : undefined}
                  onClick={() => toggleStar(currentScreen.id)}>
            <span className="star" aria-hidden="true">{favourites.includes(currentScreen.id) ? '★' : '☆'}</span>
            {t(lang, favourites.includes(currentScreen.id) ? 'favourite_remove' : 'favourite_add')}
          </button>
        ) : null}
        {/* "Ask someone about this screen" (0091): a new request carrying this page, where requests are written. */}
        {requestRights(viewer).writes && askHref(route) !== null
          ? <a className="ask-about link" href={askHref(route)!}>{t(lang, 'request_ask_about')}</a> : null}
        {prefFailed ? <Notice tone="error" text={t(lang, 'preference_not_saved')} /> : null}
        {arrival !== null && arrival.hash === formatRoute(route) ? <Notice tone="info" text={arrival.text} /> : null}
        {route.screen === 'home' ? (
          <Launcher lang={lang} groups={apps} person={person} place={placeName}
                    favourites={starredScreens} recent={entriesFor(recent, screens)}>
            {screen}
          </Launcher>
        ) : screen}
      </main>
      {peek}
      {helpOpen && topic !== null ? <HelpPanel lang={lang} title={helpTitle} topic={topic} onClose={closeHelp} /> : null}
      <ScreenSearch lang={lang} open={searchOpen} entries={screens} favourites={favourites} recent={recent}
              onClose={() => setSearchOpen(false)} />
    </div>
  );
}

/** Whether the production entry is the person's where they work: read on production and items (navigation.ts). */
function itemIsVisibleHere(ctx: Ctx): boolean {
  return itemIsVisible(PRODUCTION, ctx.viewer);
}

/**
 * The change log's sources here: each one whose own page this person is shown at the facility
 * worked at (change-log.ts). 0037 asks each with that page's gates, whatever this says.
 */
function changeLogHere(ctx: Ctx, itemsVisible: boolean): ChangeLogSource[] {
  const here = workingFacility(ctx.data.facilities, ctx.facilityId);
  const holdsStock = here !== undefined && STOCK_FACILITY_TYPES.has(here.facility_type);
  const supplies = here !== undefined && SUPPLYING_TYPES.has(here.facility_type);
  return changeLogSources({
    items: itemsVisible,
    suppliers: ctx.seesSuppliers,
    transferPrices: ctx.seesTransferPrices,
    facilities: ctx.seesFacilities,
    stock: ctx.seesStock && holdsStock,
    stockAlerts: ctx.seesStockAlerts && holdsStock,
    purchaseOrders: ctx.purchase.sees,
    purchaseLimits: ctx.purchase.seesLimits,
    batches: ctx.production.seesBatches,
    recipes: ctx.production.seesRecipes,
    replenishmentSources: ctx.ordering.seesSources,
    cutoffs: ctx.ordering.seesCutoffs && supplies,
  });
}

function Screen({ ctx, route, itemsVisible, anyVisible }: { ctx: Ctx; route: Route; itemsVisible: boolean; anyVisible: boolean }) {
  const { lang } = ctx;
  const unbuilt = route.screen === 'unknown' ? NAVIGATION.flatMap((g) => g.items).find((i) => i.id === route.id) : undefined;
  if (unbuilt !== undefined) {
    // A menu entry whose module has not reached its screens yet (navigation.ts): a planned
    // feature, shown to everyone signed in, says so and offers nothing else.
    return (
      <section>
        <header className="page-header">
          <h1>{label(lang, unbuilt.labelKey)} {unbuilt.planned === true ? <span className="soon">{t(lang, 'menu_soon')}</span> : null}</h1>
        </header>
        <Notice tone="info" text={t(lang, unbuilt.planned === true ? 'planned_feature' : 'not_built_yet')} />
      </section>
    );
  }
  if (route.screen === 'home' || route.screen === 'unknown') {
    // The home asks erp.home_cards(), which shows each card only where its page would open (ADR-0040).
    return anyVisible ? <Home ctx={ctx} /> : <Notice tone="info" text={t(lang, 'nothing_enabled')} />;
  }
  // The menu hides what the database would refuse; a typed URL meets the same answer.
  if (route.screen === 'notifications') {
    return ctx.seesBell ? <Notifications ctx={ctx} /> : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  // Identity administration (0060, ADR-0070): read and changed organisation-wide, wherever the
  // person is working, as every route there asks with no facility.
  // The capability switches (0172, ADR-0130 §6): organisation-wide, wherever the person is working.
  if (navIdOf(route) === 'capabilities') {
    if (!capabilitiesRights(ctx.viewer).sees) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'capabilities': return <CapabilitiesList ctx={ctx} />;
      case 'capability': return <CapabilityPage ctx={ctx} capabilityKey={route.capabilityKey} />;
    }
  }
  if (navIdOf(route) === 'roles' || navIdOf(route) === 'users') {
    if (!rolesRights(ctx.viewer).sees) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'roles': return <RolesList ctx={ctx} />;
      case 'role_new': return <RoleNew ctx={ctx} />;
      case 'role': return <RolePage ctx={ctx} roleKey={route.roleKey} />;
      case 'users': return <PeopleList ctx={ctx} />;
      case 'user': return <PersonPage ctx={ctx} personId={route.personId} />;
    }
  }
  if (navIdOf(route) === 'suppliers') {
    if (!ctx.seesSuppliers) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'suppliers': return <SuppliersList ctx={ctx} />;
      case 'supplier_new': return <SupplierCreate ctx={ctx} />;
      case 'supplier_import': return <SupplierImport ctx={ctx} />;
      case 'supplier': return <SupplierDetail ctx={ctx} supplierId={route.supplierId} />;
      case 'supplier_edit': return <SupplierEdit ctx={ctx} supplierId={route.supplierId} />;
      case 'supplier_contact': return <SupplierContact ctx={ctx} supplierId={route.supplierId} />;
    }
  }
  if (navIdOf(route) === 'transfer_prices') {
    if (!ctx.seesTransferPrices) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'transfer_prices': return <TransferPricesList ctx={ctx} />;
      case 'item_prices': return <ItemPrices ctx={ctx} itemId={route.itemId} />;
    }
  }
  if (navIdOf(route) === 'facilities') {
    if (!ctx.seesFacilities) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'facilities': return <FacilitiesList ctx={ctx} />;
      case 'facility_new': return <FacilityCreate ctx={ctx} />;
      case 'facility': return <FacilityDetail ctx={ctx} targetId={route.targetId} />;
      case 'facility_edit': return <FacilityEdit ctx={ctx} targetId={route.targetId} />;
    }
  }
  if (navIdOf(route) === 'stock_alerts') {
    if (!ctx.seesStockAlerts) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'stock_alerts': return <StockAlertsList ctx={ctx} />;
      case 'stock_alert_item': return <StockAlertItem ctx={ctx} itemId={route.itemId} />;
    }
  }
  if (navIdOf(route) === 'costing') {
    if (!ctx.seesCosting) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'costing': return <CostingList ctx={ctx} />;
      case 'costing_item': return <CostingItem ctx={ctx} itemId={route.itemId} />;
    }
  }
  if (navIdOf(route) === 'messages') {
    // Asked where the person works (0090); a conversation is its people's, wherever they work.
    if (!messageRights(ctx.viewer).sees) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'messages': return <MessagesList ctx={ctx} />;
      case 'message_new': return <MessageNew ctx={ctx} />;
      case 'conversation': return <ConversationScreen ctx={ctx} conversationId={route.conversationId} />;
    }
  }
  if (navIdOf(route) === 'teams') {
    // Teams are their own right (T1), changed organisation-wide only, which the pages decide.
    if (!teamRights(ctx.viewer, ctx.facilityId).sees) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'teams': return <TeamsList ctx={ctx} />;
      case 'team': return <TeamPage ctx={ctx} teamId={route.teamId} />;
    }
  }
  if (navIdOf(route) === 'requests') {
    // Asked where the person works (0091); a request is read only by its raiser and its owner.
    if (!requestRights(ctx.viewer).sees) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'requests': return <AsksList ctx={ctx} />;
      case 'request_new': return <AskNew ctx={ctx} about={route.about} />;
      case 'request': return <AskPage ctx={ctx} requestId={route.requestId} />;
    }
  }
  if (navIdOf(route) === 'calendar') {
    // Asked where the person works (0095); an entry is read by its owner, its team and those invited.
    if (!calendarRights(ctx.viewer).sees) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'calendar': return <CalendarList ctx={ctx} />;
      case 'calendar_new': return <CalendarNew ctx={ctx} />;
      case 'calendar_entry': return <CalendarEntryPage ctx={ctx} entryId={route.entryId} />;
    }
  }
  if (navIdOf(route) === 'branch_closings') {
    // Read where the person works (0070); set only organisation-wide, which the page decides.
    return seesClosings(ctx.viewer) ? <BranchClosings ctx={ctx} /> : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  if (navIdOf(route) === 'branch_transfers') {
    // Sent, received and cancelled at the branch worked at (0073), which the page checks.
    if (!seesTransfers(ctx.viewer)) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    return <BranchTransfers ctx={ctx} transferId={route.screen === 'branch_transfer' ? route.transferId : null} />;
  }
  if (navIdOf(route) === 'branch_usage') {
    // Read at the branch worked at (0075), which the page checks.
    return seesUsage(ctx.viewer) ? <BranchUsage ctx={ctx} /> : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  if (navIdOf(route) === 'purchase_limits') {
    return ctx.seesPurchaseLimits ? <PurchaseLimits ctx={ctx} /> : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  if (navIdOf(route) === 'purchase_orders') {
    if (!ctx.seesPurchaseOrders) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'purchase_orders': return <PurchaseOrdersList ctx={ctx} />;
      case 'purchase_order_new': return <PurchaseOrderNew ctx={ctx} />;
      case 'purchase_order': return <PurchaseOrderPage ctx={ctx} purchaseOrderId={route.purchaseOrderId} />;
    }
  }
  if (navIdOf(route) === 'replenishment_sources') {
    if (!ctx.ordering.seesSources) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'replenishment_sources': return <SourcesList ctx={ctx} />;
      case 'replenishment_source': return <SourceItem ctx={ctx} itemId={route.itemId} />;
    }
  }
  if (navIdOf(route) === 'order_cutoffs') {
    if (!ctx.ordering.seesCutoffs) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'order_cutoffs': return <CutoffsList ctx={ctx} />;
      case 'order_cutoff': return <CutoffFacility ctx={ctx} targetId={route.targetId} />;
    }
  }
  if (navIdOf(route) === 'par_levels') {
    if (!ctx.ordering.seesPars) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'par_levels': return <ParLevels ctx={ctx} />;
      case 'par_branch': return <ParBranch ctx={ctx} branchId={route.branchId} />;
      case 'par_item': return <ParItem ctx={ctx} branchId={route.branchId} itemId={route.itemId} />;
    }
  }
  if (navIdOf(route) === 'change_log') {
    return itemIsVisible(CHANGE_LOG, ctx.viewer)
      ? <ChangeLog ctx={ctx} sources={changeLogHere(ctx, itemsVisible)} />
      : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  if (navIdOf(route) === 'branch_order_reports') {
    // Refused without the right; with it, at a branch or an office the page says where reports are read.
    return ctx.holdsBranchOrderReports ? <BranchOrderReports ctx={ctx} /> : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  if (navIdOf(route) === 'production') {
    // Refused without the right; with it, at a warehouse, a branch or an office the page says where production is.
    if (!itemIsVisibleHere(ctx)) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'production': return <RecipesList ctx={ctx} />;
      case 'production_recipe': return <RecipeItem ctx={ctx} itemId={route.itemId} />;
      case 'production_batches': return <BatchesList ctx={ctx} />;
      case 'production_plan': return <ProductionPlan ctx={ctx} />;
      case 'production_batch_new': return <BatchNew ctx={ctx} />;
      case 'production_batch': return <BatchPage ctx={ctx} batchId={route.batchId} />;
    }
  }
  if (navIdOf(route) === 'till_sales') {
    // Refused without the right; with it, at a facility the page says till sales are the organisation's.
    if (!ctx.tillSales.holds) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    if (!ctx.tillSales.sees) return <Notice tone="info" text={t(lang, 'ts_choose_org')} />;
    switch (route.screen) {
      case 'till_sales': return <TillSalesReport ctx={ctx} />;
      case 'till_sales_import': return <TillSalesImport ctx={ctx} />;
      case 'till_sales_products': return <TillProducts ctx={ctx} />;
      case 'till_sales_lazywait': return <LazywaitBranches ctx={ctx} />;
    }
  }
  if (navIdOf(route) === 'settings') {
    // A map of the pages that keep settings (settings.ts): each row only where its page opens.
    return itemIsVisible(SETTINGS_ENTRY, ctx.viewer)
      ? <Settings lang={lang} sections={settingsFor(ctx.viewer)} />
      : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  if (navIdOf(route) === 'help') {
    // Every guide of the screens this person may open (help.ts helpChapters).
    return itemIsVisible(HELP_ENTRY, ctx.viewer)
      ? <HelpPage lang={lang} home={HELP['home'] ?? null}
          chapters={helpChapters(visibleNavigation(NAVIGATION, ctx.viewer).map((g) => ({ ...g, items: g.items.filter((i) => i.id !== 'help') })), HELP)} />
      : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  if (navIdOf(route) === 'chart_of_accounts') {
    // The books are the organisation's: the page reads and asks nothing at a facility.
    return <ChartOfAccounts ctx={ctx} />;
  }
  if (navIdOf(route) === 'general_ledger') return <GeneralLedger ctx={ctx} />;
  if (navIdOf(route) === 'journals') return <Journals ctx={ctx} />;
  if (navIdOf(route) === 'month_end') return <MonthClose ctx={ctx} />;
  if (navIdOf(route) === 'books_check') return <BooksCheck ctx={ctx} />;
  if (navIdOf(route) === 'books_dashboard') return <BooksDashboard ctx={ctx} />;
  if (navIdOf(route) === 'fixed_assets') return <FixedAssets ctx={ctx} />;
  if (navIdOf(route) === 'customers') return <Customers ctx={ctx} />;
  if (navIdOf(route) === 'bank_reconciliation') return <BankReconciliation ctx={ctx} />;
  if (navIdOf(route) === 'auditor_export') return <AuditorExport ctx={ctx} />;
  if (navIdOf(route) === 'staff') return <Staff ctx={ctx} />;
  if (navIdOf(route) === 'scheduling') return <Scheduling ctx={ctx} />;
  if (navIdOf(route) === 'staff_schedules') return <Schedules ctx={ctx} scheduleId={route.screen === 'staff_schedule' ? route.staffScheduleId : null} />;
  if (navIdOf(route) === 'financial_statements') return <FinancialStatements key="fs" ctx={ctx} view="pl" />;
  if (navIdOf(route) === 'profit_plan') return <ProfitPlan ctx={ctx} />;
  if (navIdOf(route) === 'vat_return') return <VatReturns ctx={ctx} />;
  if (navIdOf(route) === 'lazywait') {
    // Refused without the right; with it, at a facility the page says the connection is the organisation's.
    if (!ctx.lazywait.holds) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    if (!ctx.lazywait.sees) return <Notice tone="info" text={t(lang, 'lw_choose_org')} />;
    return <LazywaitConnection ctx={ctx} />;
  }
  if (navIdOf(route) === 'supplier_invoices') {
    // Refused without the right; with it, at a facility the page says finance is the organisation's.
    if (!ctx.supplierInvoices.holds) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    if (!ctx.supplierInvoices.sees) return <Notice tone="info" text={t(lang, 'si_choose_org')} />;
    switch (route.screen) {
      case 'invoices': return <InvoicesList ctx={ctx} />;
      case 'invoice_new': return <InvoiceNew ctx={ctx} />;
      case 'invoice': return <InvoicePage ctx={ctx} supplierInvoiceId={route.supplierInvoiceId} />;
      case 'invoice_bills': return <BillsToInvoice ctx={ctx} />;
      case 'invoice_on_bill': return <InvoiceOnBill ctx={ctx} billId={route.billId} />;
    }
  }
  if (navIdOf(route) === 'payment_requests') {
    // Refused without the right; with it, at a facility the page says finance is the organisation's.
    if (!ctx.paymentRequests.holds) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    if (!ctx.paymentRequests.sees) return <Notice tone="info" text={t(lang, 'pay_choose_org')} />;
    switch (route.screen) {
      case 'payment_requests': return <RequestsList ctx={ctx} />;
      case 'payment_request_new': return <RequestNew ctx={ctx} />;
      case 'payment_request': return <RequestPage ctx={ctx} paymentRequestId={route.paymentRequestId} />;
      case 'payment_changes': return <ChangesList ctx={ctx} />;
      case 'payment_change_new': return <ChangeNew ctx={ctx} supplierInvoiceId={route.supplierInvoiceId} />;
      case 'payment_change': return <ChangePage ctx={ctx} paymentChangeId={route.paymentChangeId} />;
      case 'supplier_statements': return <StatementsList ctx={ctx} />;
      case 'supplier_statement_new': return <StatementNew ctx={ctx} />;
      case 'supplier_statement': return <StatementPage ctx={ctx} supplierStatementId={route.supplierStatementId} />;
      case 'recurring_payments': return <RecurringList ctx={ctx} />;
      case 'recurring_payment_new': return <RecurringNew ctx={ctx} />;
      case 'recurring_payment': return <RecurringPage ctx={ctx} recurringPaymentId={route.recurringPaymentId} />;
      case 'payables_calendar': return <PayablesCalendar ctx={ctx} />;
      case 'payments_dashboard': return <PaymentsDashboard ctx={ctx} />;
      case 'expense_alerts': return <ExpenseAlerts ctx={ctx} />;
      case 'payment_reminders': return <PaymentReminders ctx={ctx} />;
      case 'second_approval': return <SecondApprovalPage ctx={ctx} />;
      case 'purchase_budgets': return <PurchaseBudgets ctx={ctx} />;
      case 'spend_lists': return <SpendLists ctx={ctx} />;
      case 'budgets': return <Budgets ctx={ctx} />;
    }
  }
  if (navIdOf(route) === 'petty_cash') {
    if (!ctx.pettyCash.holds) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    if (route.screen === 'petty_cash') return <PettyCashList ctx={ctx} />;
    if (route.screen === 'petty_cash_box') return <PettyCashBoxPage ctx={ctx} boxId={route.boxId} />;
  }
  if (navIdOf(route) === 'maintenance') {
    if (!ctx.maintenance.holdsJobs) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'maintenance_jobs': return <JobsList ctx={ctx} />;
      case 'maintenance_job_new': return <JobNew ctx={ctx} />;
      case 'maintenance_job': return <JobPage ctx={ctx} maintenanceJobId={route.maintenanceJobId} />;
      case 'maintenance_schedules': return <SchedulesList ctx={ctx} />;
      case 'maintenance_schedule_new': return <ScheduleNew ctx={ctx} />;
      case 'maintenance_schedule': return <SchedulePage ctx={ctx} maintenanceScheduleId={route.maintenanceScheduleId} />;
      case 'maintenance_licenses': return <LicensesList ctx={ctx} />;
      case 'maintenance_license_new': return <LicenseNew ctx={ctx} />;
      case 'maintenance_license': return <LicensePage ctx={ctx} maintenanceLicenseId={route.maintenanceLicenseId} />;
      case 'maintenance_assets': return <AssetsList ctx={ctx} />;
      case 'maintenance_costs': return <MaintenanceCosts ctx={ctx} />;
      case 'maintenance_asset_new': return <AssetNew ctx={ctx} />;
      case 'maintenance_asset': return <AssetPage ctx={ctx} maintenanceAssetId={route.maintenanceAssetId} />;
    }
  }
  if (navIdOf(route) === 'my_jobs') {
    if (!ctx.maintenance.holdsWork) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'my_jobs': return <MyJobs ctx={ctx} />;
      case 'my_job': return <JobPage ctx={ctx} maintenanceJobId={route.maintenanceJobId} from="mine" />;
    }
  }
  if (navIdOf(route) === 'deliveries') {
    if (!ctx.deliveries.holdsRoutes) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'delivery_board': return <DeliveryBoard ctx={ctx} />;
      case 'delivery_routes': return <DriverRoutes ctx={ctx} />;
      case 'picking_sheet': return <PickingSheet ctx={ctx} />;
      case 'driver_performance': return <DriverPerformance ctx={ctx} />;
    }
  }
  if (navIdOf(route) === 'my_deliveries') {
    return ctx.deliveries.holdsDeliveries ? <MyDeliveries ctx={ctx} /> : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  if (navIdOf(route) === 'cash_purchases') {
    // Refused without the right; with it, organisation-wide, at a branch or an office the page says where purchases are.
    if (!itemIsVisible(CASH.purchases, ctx.viewer)) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'cash_purchases': return <CashPurchasesList ctx={ctx} />;
      case 'cash_purchase_new': return <CashPurchaseNew ctx={ctx} />;
      case 'cash_purchase': return <CashPurchasePage ctx={ctx} decisionId={route.decisionId} />;
    }
  }
  if (navIdOf(route) === 'stock_day') {
    return itemIsVisible(CASH.day, ctx.viewer) ? <StockDay ctx={ctx} /> : <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  }
  if (navIdOf(route) === 'branch_orders') {
    if (!ctx.branchOrders.sees) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'branch_orders': return <BranchOrdersList ctx={ctx} />;
      case 'branch_order_new': return <BranchOrderNew ctx={ctx} />;
      case 'branch_order': return <BranchOrderPage ctx={ctx} branchOrderId={route.branchOrderId} />;
    }
  }
  if (navIdOf(route) === 'current_stock') {
    if (!ctx.seesStock) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
    switch (route.screen) {
      case 'current_stock': return <StockList ctx={ctx} />;
      case 'stock_item': return <StockItem ctx={ctx} itemId={route.itemId} />;
      case 'stock_decision': return <StockDecisionPage ctx={ctx} decisionId={route.decisionId} />;
      case 'stock_adjust': return <StockAdjust ctx={ctx} />;
      case 'stock_count': return <StockCount ctx={ctx} />;
      case 'stock_opening': return <StockOpening ctx={ctx} />;
    }
  }
  if (!itemsVisible) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  switch (route.screen) {
    case 'items': return <ItemsList ctx={ctx} />;
    case 'item_new': return <ItemCreate ctx={ctx} />;
    case 'item_import': return <ItemImport ctx={ctx} />;
    case 'item': return <ItemDetail ctx={ctx} itemId={route.itemId} />;
    case 'item_edit': return <ItemEdit ctx={ctx} itemId={route.itemId} />;
  }
}
