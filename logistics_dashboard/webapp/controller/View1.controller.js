sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "genslogiques/logisticsdashboard/utils/LayoutHelper",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/core/Fragment",
    "sap/m/SelectDialog",
    "sap/m/StandardListItem",
    "sap/ui/core/Element",
    "sap/base/Log",
    "sap/ui/model/Sorter"
], function (Controller, JSONModel, LayoutHelper, MessageToast, MessageBox, Filter, FilterOperator, Fragment,
    SelectDialog, StandardListItem, Element, Log, Sorter) {
    "use strict";

    // Startup parameter name(s) the external deal app (CommodityManagementDeal-lookup) uses
    // for the Deal Number filter. Must match the target app's filter property name exactly.
    var DEAL_NAV_PARAM_NAMES = ["CmmdtyMgmtDeal", "DealNumber"];

    var DEAL_DETAIL_ROUTE = "&/Deal/Details/?id={0}";

    // ── Pure Date & Type Utility Helpers ─────────────────────────────────────
    function _parseDate(vDate) {
        if (!vDate) {
            return null;
        }
        if (vDate instanceof Date) {
            return isNaN(vDate.getTime()) ? null : vDate;
        }
        if (typeof vDate === "string") {
            var mOData = /\/Date\((\d+)\)\//.exec(vDate);
            if (mOData) {
                return new Date(parseInt(mOData[1], 10));
            }
            var d = new Date(vDate);
            if (!isNaN(d.getTime())) {
                return d;
            }
        }
        return null;
    }

    function _toODataDate(vDate) {
        var d = _parseDate(vDate);
        return d || null;
    }

    function _toStartOfDay(d) {
        if (!d || !(d instanceof Date) || isNaN(d.getTime())) {
            return null;
        }
        return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }

    function _toODataMonth(vDate, sFallbackMonth) {
        if (sFallbackMonth && typeof sFallbackMonth === "string" && sFallbackMonth.trim()) {
            var sClean = sFallbackMonth.trim();
            if (sClean.length === 1) {
                return "0" + sClean;
            }
            if (sClean.length === 2 && !isNaN(parseInt(sClean, 10))) {
                return sClean;
            }
        }
        var d = _parseDate(vDate);
        if (d) {
            return String(d.getMonth() + 1).padStart(2, "0");
        }
        return sFallbackMonth || "";
    }

    // Dynamic MOT description map - populated from actual data
    var _motDescMap = {};

    function _motDisplay(sCode) {
        if (!sCode) { return ""; }
        var sDesc = _motDescMap[sCode] || "";
        return sDesc ? (sCode + " \u2014 " + sDesc) : sCode;
    }

    function _fmtDate(vDate) {
        var d = _parseDate(vDate);
        if (!d) { return ""; }
        return (d.getUTCMonth() + 1) + "/" + d.getUTCDate() + "/" + d.getUTCFullYear();
    }

    function _fmtQty(n, sUOM) {
        return parseFloat(n || 0).toLocaleString("en-US") + (sUOM ? " " + sUOM : "");
    }

    return Controller.extend("genslogiques.logisticsdashboard.controller.View1", {

        // ── Lifecycle ────────────────────────────────────────────────────────────
        onExit() {
            // Dialogs are view dependents and get destroyed with the view;
            // only the global full-screen scroll lock on <body> needs cleanup.
            document.body.classList.remove("fullScreenLock");
        },

        // ── Side navigation (replaces the old top IconTabBar) ────────────────
        // Menu key -> ScrollContainer that holds that screen's fragment.
        _mSideNavPages: {
            deals: "MainPnlScr010",
            position: "MainPnlScr012",
            nominations: "MainPnlScr014"
        },

        onSideNavSelect: function (oEvent) {
            var oItem = oEvent.getParameter("item");
            var sKey = oItem && oItem.getKey();
            if (sKey === "collapse") {
                // "Collapse" is an action, not a screen: toggle and keep the current screen selected
                this.onToggleSideNav();
                this.byId("MainPnlSideNav007").setSelectedKey(this._sSideNavKey || "deals");
                return;
            }
            this._showSideNavPage(sKey);
        },

        _showSideNavPage: function (sKey) {
            var sPageId = this._mSideNavPages[sKey];
            var oNav = this.byId("MainPnlNav009");
            var oPage = sPageId && this.byId(sPageId);
            if (oNav && oPage) {
                this._sSideNavKey = sKey;
                oNav.to(oPage);
            }
        },

        onToggleSideNav: function () {
            var oSideNav = this.byId("MainPnlSideNav007");
            if (!oSideNav) {
                return;
            }
            var bExpanded = !oSideNav.getExpanded();
            oSideNav.setExpanded(bExpanded);
            var oToggle = this.byId("MainPnlNavCollapse");
            if (oToggle) {
                // Collapsed: arrow only, so no "Expand" label spills over the page; tooltip explains it
                oToggle.setText(bExpanded ? "Collapse" : "");
                oToggle.setTooltip(bExpanded ? "" : "Expand menu");
                oToggle.setIcon(bExpanded ? "sap-icon://navigation-left-arrow" : "sap-icon://navigation-right-arrow");
            }
            // Drop focus from the menu so UI5 does not keep an item's label popped out
            var oNavDom = oSideNav.getDomRef();
            if (oNavDom && document.activeElement && oNavDom.contains(document.activeElement)) {
                document.activeElement.blur();
            }
        },

        onInit() {
            // Always use compact density (smaller rows, inputs, buttons) — the launchpad
            // otherwise picks cozy, which shows far less data per screen
            this.getView().addStyleClass("sapUiSizeCompact");

            // Resolve the logo relative to the app, not the page URL — in the launchpad
            // "../Images/..." points outside the app and the logo does not load
            var oLogo = this.byId("MainPnlImg005");
            if (oLogo) {
                oLogo.setSrc(sap.ui.require.toUrl("genslogiques/logisticsdashboard/Images/Gens-logo.png"));
            }

            // ── Separate filter state per tab ─────────────────────────────────
            this._oDealFilterState = {
                fromDate: null,
                toDate: null,
                commodityKeys: [],
                materialGroupKeys: [],
                uomKeys: [],
                motKey: "01"   // default MoT = Truck
            };
            this._oPosFilterState = {
                fromDate:      null,
                toDate:        null,
                commodityKeys: [],
                motKey:        "01"   // default MoT = Truck
            };

            // Initialise JSON models for both controls
            var oUniqDealCmdtyModel = new JSONModel({ UniqDealCmdtySet: [] });
            this.getView().setModel(oUniqDealCmdtyModel, "UniqDealCmdtyData");
            // Commodity filter (Deals Overview) = MaterialDesc of the selected Material Group(s)
            var oMatDescModel = new JSONModel({ MaterialDescSet: [] });
            oMatDescModel.setSizeLimit(10000);
            this.getView().setModel(oMatDescModel, "MaterialDescData");
            this._iMatDescRequestId = 0;

            // Material Group / Materials: search by code (numeric) or name (alphabetic)
            this._setupCodeAndNameSearch("MainPnlFra011--_IDGenMultiComboBox");
            this._setupCodeAndNameSearch("MainPnlFra011--DlPnl1Cbo011");

            // Material Group value help (Deals Overview)
            var oMatGrpModel = new JSONModel({ MaterialGroupSet: [] });
            oMatGrpModel.setSizeLimit(10000); // default limit of 100 would cut the list
            this.getView().setModel(oMatGrpModel, "MaterialGroupData");
            this._loadMaterialGroups();

            // UOM value help (Deals Overview)
            var oUomModel = new JSONModel({ UnitOfMeasureSet: [] });
            oUomModel.setSizeLimit(10000);
            this.getView().setModel(oUomModel, "UomData");

            var oDealQtyMotModel = new JSONModel({ DealQtyMotSet: [] });
            this.getView().setModel(oDealQtyMotModel, "dealQtyMotData");

            var oDealDetailModel = new JSONModel({ DealDetailSet: [] , hasMore: false });
            oDealDetailModel.setSizeLimit(100000); // default 100 would cut the table on long date ranges
            this.getView().setModel(oDealDetailModel, "DealDetailData");
            // Pagination tracking state for DealDetail
            this._sNextDealUrl = null;
            this._aAllDealResults = [];
            this._aDealBuffer = [];
            this._onDealDetailLoadedCallback = null;

            // Track latest Deals request
             this._iDealsRequestId = 0;
            
            var oTotalSummaryModel = new JSONModel({ TotalSummarySet: [] });
            this.getView().setModel(oTotalSummaryModel, "TotalSummaryData");

            var oPlanQtyMotModel = new JSONModel({ PlanQtyMotSet: [] });
            this.getView().setModel(oPlanQtyMotModel, "PlanQtyMotData");

            var oEntDetailModel = new JSONModel({ EntDetailSet: [] });
            this.getView().setModel(oEntDetailModel, "EntDetailData");

            var oOblDetailModel = new JSONModel({ OblDetailSet: [] });
            this.getView().setModel(oOblDetailModel, "OblDetailData");
           

            // Nomination Details Model
var oNomDetailsModel = new JSONModel({ NomDetailsSet: [] });
this.getView().setModel(oNomDetailsModel, "NomDetailsData");

// Ticket Details Model
var oTicketDetailsModel = new JSONModel({  TicketDetailsSet: [] });
this.getView().setModel( oTicketDetailsModel, "TicketDetailsData" );

// =====================================================
// Nomination Dropdown Models
// =====================================================

var oNomCmdtyModel = new JSONModel({
    UniqNomCmdtySet: []
});
this.getView().setModel(
    oNomCmdtyModel,
    "UniqNomCmdtyData"
);


var oNomLocModel = new JSONModel({
    UniqNomLocSet: []
});
this.getView().setModel(
    oNomLocModel,
    "UniqNomLocData"
);


var oNomStatModel = new JSONModel({
    UniqNomStatSet: []
});
this.getView().setModel(
    oNomStatModel,
    "UniqNomStatData"
);


// Keep complete nomination result
this._aNominationResults = [];

// Nomination filter state
this._oNomFilterState = {
    fromDate: null,
    toDate: null,
    dealId: "",
    nominationId: "",
    commodity: "",
    location: "",
    status: ""
};



            var oPosSmryModel = new JSONModel({ PosSmrySet: [] });
            this.getView().setModel(oPosSmryModel, "PosSmryData");

            // Mode of Transport dropdown items (loaded from /ModeOfTransport(...)/Set)
            this.getView().setModel(new JSONModel({ DealModes: [], PosModes: [] }), "ModeData");

            var oMatchPosModel = new JSONModel({ MatchPosSet: [] });
            this.getView().setModel(oMatchPosModel, "MatchPosData");

            // Nomination Dialog & Value Help models
            this.getView().setModel(new JSONModel({ options: [] }), "nomMOTModel");
            this.getView().setModel(new JSONModel({ results: [] }), "CarrierVHDModel");
            this.getView().setModel(new JSONModel({ results: [] }), "ShipperVHDModel");
            this.getView().setModel(new JSONModel({ results: [] }), "VehicleVHDModel");

            // Local UI state for view-level toggles (e.g. Deals table full screen)
            var oViewModel = new JSONModel({ isTableFullScreen: false });
            this.getView().setModel(oViewModel, "view");

                var oComponentData =
        this.getOwnerComponent().getComponentData();

    var oStartupParameters =
        oComponentData &&
        oComponentData.startupParameters;

    var sDealId =
        oStartupParameters &&
        oStartupParameters.DealId &&
        oStartupParameters.DealId[0];

    if (sDealId) {

        console.log("Received Deal ID:", sDealId);

        this.getOwnerComponent()
            .getRouter()
            .navTo("DealObject", {
                dealId: sDealId
            });
    }

        },

  onAfterRendering: function () {

    // =====================================================
    // Deals Overview default filters
    // =====================================================

    if (!this._bDefaultDealsInitialized) {

        this._bDefaultDealsInitialized = true;

        this._initializeDefaultDealsFilters();
    }


    // =====================================================
    // Logistics Planning default filters
    // =====================================================

    if (!this._bDefaultPlanningInitialized) {

        this._bDefaultPlanningInitialized = true;

        this._initializeDefaultPlanningFilters();
    }

    // =====================================================
// Nominations default filters
// =====================================================

if (!this._bDefaultNominationInitialized) {

    this._bDefaultNominationInitialized = true;

    this._initializeDefaultNominationFilters();
}

},


 _initializeDefaultDealsFilters: function () {

    // =====================================================
    // 1. Calculate default date range
    // =====================================================

    var dToday = new Date();

    var dFromDate = new Date(dToday);

    dFromDate.setMonth(
        dFromDate.getMonth() - 1
    );


    // =====================================================
    // 2. Store default filter values
    // =====================================================

    this._oDealFilterState.fromDate = dFromDate;
    this._oDealFilterState.toDate = dToday;

    // Default Mode = Truck
    this._oDealFilterState.motKey = "01";

    // No commodity filter
    this._oDealFilterState.commodityKeys = [];


    // =====================================================
    // 3. Get controls from DealsOverview fragment
    // =====================================================

    var oFromDate = this.byId(
        "MainPnlFra011--DlPnl1DPFrom"
    );

    var oToDate = this.byId(
        "MainPnlFra011--DlPnl1DPTo"
    );

    var oMode = this.byId(
        "MainPnlFra011--DlPnl1SgB007"
    );


    // =====================================================
    // 4. Set Date Range
    // =====================================================

    if (oFromDate && oToDate) {

        this._setDealFromToDates(dFromDate, dToday);

        Log.debug("Default Date Range set:", [dFromDate, dToday].join(" "));

    } else {

        Log.error("From / To Date pickers not found");

        return;
    }


    // =====================================================
    // 5. Set Mode = Truck
    // =====================================================

    if (oMode) {

        oMode.setSelectedKey("01");   // 01 = Truck / Road (items come from the backend)

        Log.debug("Default Mode set: 01");

        this._loadModesOfTransport("deal", dFromDate, dToday);

    } else {

        Log.error("Mode Select not found");

        return;
    }


    // =====================================================
    // 6. Load Deals data using default filters
    // =====================================================

    var oModel = this.getView().getModel();

    if (!oModel) {

        Log.error("OData model not available");

        return;
    }


    // Wait until OData metadata is available
    oModel.metadataLoaded().then(function () {

        Log.debug("Loading Deals data with default filters...");

        this._applyDealsFilters(
            dFromDate,
            dToday
        );

    }.bind(this));

},

_initializeDefaultPlanningFilters: function () {

    // =====================================================
    // 1. Calculate default date range
    //    From = today - 1 month
    //    To   = today
    // =====================================================

    var dToday = new Date();

    var dFromDate = new Date(dToday);

    dFromDate.setMonth(
        dFromDate.getMonth() - 1
    );


    // =====================================================
    // 2. Store default date range and mode in filter state
    // =====================================================

    this._oPosFilterState.fromDate = dFromDate;
    this._oPosFilterState.toDate = dToday;
    this._oPosFilterState.motKey = "01";   // default Mode = Truck

    // No commodity selected initially
    this._oPosFilterState.commodityKeys = [];


    // =====================================================
    // 3. Get Logistics Planning controls
    // =====================================================

    var oMode = this.byId(
        "MainPnlFra013--modeSeg"
    );


    // =====================================================
    // 4. Set default date range & mode in UI
    // =====================================================

    if (this._setFromToDates("MainPnlFra013--posFromDp", "MainPnlFra013--posToDp", dFromDate, dToday)) {

        Log.debug("Default Logistics Date Range set:", [dFromDate, dToday].join(" "));

    } else {

        Log.error("Logistics From / To Date pickers not found");

        return;
    }

    if (oMode) {
        oMode.setSelectedKey("01");   // 01 = Truck / Road (items come from the backend)
        Log.debug("Default Logistics Mode set: 01");
        this._loadModesOfTransport("pos", this._oPosFilterState.fromDate, this._oPosFilterState.toDate);
    }


    // =====================================================
    // 5. Get OData model
    // =====================================================

    var oModel = this.getView().getModel();

    if (!oModel) {

        Log.error("OData model not available");

        return;
    }


    // =====================================================
    // 6. Wait for metadata and load default data
    // =====================================================

    oModel.metadataLoaded().then(function () {

        Log.debug("Loading default Logistics Planning data...");

        this._applyPositionFilters(
            dFromDate,
            dToday
        );

    }.bind(this));
},


_initializeDefaultNominationFilters: function () {

    // =====================================================
    // 1. Calculate default date range
    // From = today - 1 month
    // To   = today
    // =====================================================

    var dToday = new Date();

    var dFromDate = new Date(dToday);

    dFromDate.setMonth(
        dFromDate.getMonth() - 1
    );


    // =====================================================
    // 2. Store default filter values
    // =====================================================

    this._oNomFilterState.fromDate = dFromDate;
    this._oNomFilterState.toDate = dToday;


    // =====================================================
    // 3. Get Nomination DateRangeSelection
    // =====================================================

    // =====================================================
    // 4. Set default From / To Date in UI
    // =====================================================

    if (this._setFromToDates("MainPnlFra015--NomPnl1DPFrom", "MainPnlFra015--NomPnl1DPTo", dFromDate, dToday)) {

        Log.debug("Default Nomination Date Range set:", [dFromDate, dToday].join(" "));

    } else {

        Log.error("Nomination From / To Date pickers not found");

        return;
    }


    // =====================================================
    // 5. Get OData model
    // =====================================================

    var oModel = this.getView().getModel();

    if (!oModel) {

        Log.error("OData model not available");

        return;
    }


    // =====================================================
    // 6. Wait for OData metadata
    // =====================================================

oModel.metadataLoaded().then(function () {

    Log.debug("Loading Nomination Details with default filters...");

    // Load dropdown values
    this._loadNominationDropdownData();

    // Load Nomination Details
    this._applyNominationFilters(
        dFromDate,
        dToday
    );

    // Load Ticket Details
    this._applyTicketFilters(
        dFromDate,
        dToday
    );

}.bind(this));
},

// Prepend an "All ..." option (key "") to a dropdown list and drop any
// blank entries from the backend. An empty key means "no filter" in
// _filterNominationTable, so "All ..." shows every row.
_withAllOption: function (aResults, sKeyProp, sTextProp, sAllText) {

    var aItems = (aResults || []).filter(function (oItem) {
        return String((oItem && oItem[sKeyProp]) || "").trim() !== "";
    });

    var oAll = {};
    oAll[sKeyProp] = "";
    oAll[sTextProp] = sAllText;
    aItems.unshift(oAll);

    return aItems;
},

_loadNominationDropdownData: function () {

    var oModel = this.getView().getModel();

    if (!oModel) {
        Log.error("OData model not available.");
        return;
    }


    // =====================================================
    // 1. Commodity
    // =====================================================

    oModel.read("/UniqNomCmdty", {

       success: function (oData) {

    var aResults = this._withAllOption(
        oData && oData.results,
        "Commodity",
        "CommodityName",
        "All Commodities"
    );

    var oCmdtyModel = this.getView().getModel(
        "UniqNomCmdtyData"
    );

    if (oCmdtyModel) {
        oCmdtyModel.setProperty(
            "/UniqNomCmdtySet",
            aResults
        );
    }

}.bind(this),

        error: function (oError) {

            Log.error("Error loading UniqNomCmdty:", oError);

        }.bind(this)
    });


    // =====================================================
    // 2. Location
    // =====================================================

    oModel.read("/UniqNomLoc", {

        success: function (oData) {

            var aResults = this._withAllOption(
                oData && oData.results,
                "LocationId",
                "LocationName",
                "All Locations"
            );

            var oLocModel =
                this.getView().getModel(
                    "UniqNomLocData"
                );

            if (oLocModel) {

                oLocModel.setProperty(
                    "/UniqNomLocSet",
                    aResults
                );
            }

            Log.debug("Nomination Location:", aResults);

        }.bind(this),

        error: function (oError) {

            Log.error("Error loading UniqNomLoc:", oError);

        }.bind(this)
    });


    // =====================================================
    // 3. Status
    // =====================================================

    oModel.read("/UniqNomStat", {

        success: function (oData) {

            var aResults = this._withAllOption(
                oData && oData.results,
                "Status",
                "StatusDescription",
                "All Statuses"
            );

            var oStatModel =
                this.getView().getModel(
                    "UniqNomStatData"
                );

            if (oStatModel) {

                oStatModel.setProperty(
                    "/UniqNomStatSet",
                    aResults
                );
            }

            Log.debug("Nomination Status:", aResults);

        }.bind(this),

        error: function (oError) {

            Log.error("Error loading UniqNomStat:", oError);

        }.bind(this)
    });
},




        // ══════════════════════════════════════════════════════════════════════
        //  DEALS OVERVIEW TAB — Filter Handlers
        // ══════════════════════════════════════════════════════════════════════

        // ── SmartTables in Logistics Planning and Nominations ─────────────────
        // Local SmartTable id -> how that table loads.
        //   params    : parameterised CDS view (the From / To dates go in the URL)
        //   tab       : which From / To dates to use ("pos" = Logistics Planning, "nom" / "ticket" = Nominations)
        //   cmdtyMot  : apply the Logistics Planning Commodity + Mode filters
        //   nomFilters: apply the Nominations Deal ID / Nomination ID / Commodity / Location / Status filters
        //   sort      : default sort when the user has not chosen one ("newest first")
        _mSmartTableCfg: {
            entSmt:        { prefix: "MainPnlFra013--", tab: "pos", params: "/EntDetails", cmdtyMot: true },
            oblSmt:        { prefix: "MainPnlFra013--", tab: "pos", params: "/OblDetails", cmdtyMot: true },
            invSmt:        { prefix: "MainPnlFra013--", tab: "pos" },
            monthSmt:      { prefix: "MainPnlFra013--", tab: "pos", params: "/PositionsSummary" },
            matchSmt:      { prefix: "MainPnlFra013--", tab: "pos", cmdtyMot: true, sort: ["CreatedAt", true] },
            NomPnl2Smt070: { prefix: "MainPnlFra015--", tab: "nom", params: "/NomDetails", nomFilters: true, sort: ["NominationKey", true] },
            NomPnl3Smt150: { prefix: "MainPnlFra015--", tab: "ticket", params: "/TicketDetails", sort: ["TicketKey", true] }
        },

        // From / To dates a SmartTable should load with
        _getSmartTableDates: function (sTab) {
            var oPos = this._oPosFilterState || {};
            var oNom = this._oNomFilterState || {};
            if (sTab === "pos") {
                return this._oPosSmtDates || { from: oPos.fromDate, to: oPos.toDate };
            }
            if (sTab === "ticket") {
                return this._oTicketSmtDates || { from: oNom.fromDate, to: oNom.toDate };
            }
            return this._oNomSmtDates || { from: oNom.fromDate, to: oNom.toDate };
        },

        // Sets /Entity(p_FromDate=..,p_ToDate=..)/Set for parameterised tables. false = no dates yet
        _setSmartTablePath: function (oSmt, oCfg) {
            if (!oCfg.params) {
                return true;
            }
            var oDates = this._getSmartTableDates(oCfg.tab);
            if (!oDates.from || !oDates.to) {
                return false;
            }
            oSmt.setTableBindingPath(this.getView().getModel().createKey(oCfg.params, {
                p_FromDate: this._formatODataDate(oDates.from),
                p_ToDate:   this._formatODataDate(oDates.to)
            }) + "/Set");
            return true;
        },

        // Reloads one SmartTable (waits until it has read the metadata, if needed)
        _rebindSmartTable: function (sKey) {
            var oCfg = this._mSmartTableCfg[sKey];
            var oSmt = oCfg && (this.byId(oCfg.prefix + sKey) || this.byId(sKey));
            if (!oSmt) {
                return;
            }
            this._mSmtWaiting = this._mSmtWaiting || {};
            var fnRebind = function () {
                this._mSmtWaiting[sKey] = false;
                if (this._setSmartTablePath(oSmt, oCfg)) {
                    oSmt.rebindTable(true);
                }
            }.bind(this);
            if (oSmt.isInitialised && oSmt.isInitialised()) {
                fnRebind();
            } else if (!this._mSmtWaiting[sKey]) {
                this._mSmtWaiting[sKey] = true;
                oSmt.attachEventOnce("initialise", fnRebind);
            }
        },

        // Fired by every Planning / Nominations SmartTable before it loads
        // (also after sort / filter / view changes in the table itself)
        onSmartTableBeforeRebind: function (oEvent) {
            var oSmt = oEvent.getSource();
            var sKey = oSmt.getId().split("--").pop();
            var oCfg = this._mSmartTableCfg[sKey];
            var oBP  = oEvent.getParameter("bindingParams");
            if (!oCfg) {
                return;
            }
            if (!this._setSmartTablePath(oSmt, oCfg)) {
                oBP.preventTableBind = true;   // no From / To date yet
                return;
            }

            // Read complete rows, as before: the matching / nomination logic uses fields
            // that are not necessarily shown as columns. The SmartTable needs a non-empty
            // column list, so request every field of the entity (taken from the service metadata)
            var sAllFields = this._getAllEntityFields(oSmt.getEntitySet());
            if (sAllFields && oBP.parameters) {
                oBP.parameters.select = sAllFields;
            }

            // Logistics Planning: Commodity + Mode
            if (oCfg.cmdtyMot) {
                var oPos = this._oPosFilterState || {};
                var aCmdty = oPos.commodityKeys || [];
                if (aCmdty.length) {
                    oBP.filters.push(new Filter({
                        filters: aCmdty.map(function (sKey2) {
                            return new Filter("Commodity", FilterOperator.EQ, sKey2);
                        }),
                        and: false
                    }));
                }
                var sMot = (oPos.motKey && oPos.motKey.trim()) ? oPos.motKey.trim() : "";
                if (sMot) {
                    oBP.filters.push(new Filter("ModeOfTransport", FilterOperator.EQ, sMot));
                }
            }

            // Nominations: Deal ID / Nomination ID (contains), Commodity / Location / Status (equals)
            if (oCfg.nomFilters) {
                var oNom = this._oNomFilterState || {};
                var sDeal = String(oNom.dealId || "").trim();
                var sNomId = String(oNom.nominationId || "").trim();
                if (sDeal) {
                    oBP.filters.push(new Filter("DealNumber", FilterOperator.Contains, sDeal.toUpperCase()));
                }
                if (sNomId) {
                    oBP.filters.push(new Filter("NominationKey", FilterOperator.Contains, sNomId.toUpperCase()));
                }
                if (oNom.commodity) {
                    oBP.filters.push(new Filter("Commodity", FilterOperator.EQ, oNom.commodity));
                }
                if (oNom.location) {
                    oBP.filters.push(new Filter("Locationid", FilterOperator.EQ, oNom.location));
                }
                if (oNom.status) {
                    oBP.filters.push(new Filter("Status", FilterOperator.EQ, oNom.status));
                }
            }

            // Default "newest first" sort when the user has not picked a sort
            if (oCfg.sort && oBP.sorter && oBP.sorter.length === 0) {
                oBP.sorter.push(new Sorter(oCfg.sort[0], oCfg.sort[1]));
            }
        },

        // "Field1,Field2,..." = all properties of an entity set (no navigation properties)
        _getAllEntityFields: function (sEntitySet) {
            this._mEntityFields = this._mEntityFields || {};
            if (this._mEntityFields[sEntitySet]) {
                return this._mEntityFields[sEntitySet];
            }
            try {
                var oMeta = this.getView().getModel().getMetaModel();
                var oSet = oMeta.getODataEntitySet(sEntitySet);
                var oType = oSet && oMeta.getODataEntityType(oSet.entityType);
                var sFields = oType && oType.property ? oType.property.map(function (oProp) {
                    return oProp.name;
                }).join(",") : "";
                this._mEntityFields[sEntitySet] = sFields;
                return sFields;
            } catch (e) {
                Log.warning("Could not read fields of " + sEntitySet, e);
                return "";
            }
        },

        // Keeps each table's Full screen button as the last button in its toolbar row
        onSmartTableInit: function (oEvent) {
            var oSmt = oEvent.getSource();
            this._pinSmartTableToolbar(oSmt);
            this._moveFullScreenButtonsLast(oSmt);
            oSmt.attachDataReceived(function () {
                this._moveFullScreenButtonsLast(oSmt);
            }, this);
        },

        // The SmartTable toolbar is pinned to the top of its scroll box by CSS (style.css,
        // "SMARTTABLE TOOLBAR STAYS IN PLACE"). Column headers sit right under it, so the CSS
        // needs the toolbar's real height: measure it each time the toolbar is drawn.
        _pinSmartTableToolbar: function (oSmt) {
            var oToolbar = oSmt && oSmt.getToolbar && oSmt.getToolbar();
            if (!oToolbar || oToolbar.data("smtPinned")) {
                return;
            }
            oToolbar.data("smtPinned", true);
            oToolbar.addEventDelegate({
                onAfterRendering: function () {
                    this._setSmartTableBarHeight(oSmt, oToolbar);
                }
            }, this);
            this._setSmartTableBarHeight(oSmt, oToolbar);
        },

        _setSmartTableBarHeight: function (oSmt, oToolbar) {
            var oBarDom = oToolbar.getDomRef();
            var oSmtDom = oSmt.getDomRef();
            if (!oBarDom || !oSmtDom || !oBarDom.offsetHeight) {
                return;
            }
            var oBox = oSmtDom.closest(".sapMScrollCont") || oSmtDom;
            oBox.style.setProperty("--smtBarH", oBarDom.offsetHeight + "px");
        },

        _moveFullScreenButtonsLast: function (oSmt) {
            var oToolbar = oSmt && oSmt.getToolbar && oSmt.getToolbar();
            if (!oToolbar) {
                return;
            }
            var aContent = oToolbar.getContent();
            var aFull = aContent.filter(function (oCtrl) {
                var sIcon = (oCtrl.getIcon && oCtrl.getIcon()) || "";
                var sLocalId = oCtrl.getId().split("--").pop();
                return sIcon.indexOf("full-screen") !== -1 && /full/i.test(sLocalId);
            });
            if (!aFull.length) {
                return;
            }
            var aTail = aContent.slice(aContent.length - aFull.length);
            var bAlreadyLast = aFull.every(function (oBtn, i) { return aTail[i] === oBtn; });
            if (bAlreadyLast) {
                return;
            }
            aFull.forEach(function (oBtn) {
                oToolbar.removeContent(oBtn);
                oToolbar.addContent(oBtn);
            });
        },

        // ── Deal Details SmartTable ───────────────────────────────────────────
        // Reloads the SmartTable with the current From/To, Mode and Commodity filters
        _rebindDealSmartTable: function () {
            var oSmt = this.byId("MainPnlFra011--DlPnl2Smt060");
            if (!oSmt) {
                return;
            }
            var fnRebind = function () {
                this._bDealSmtWaiting = false;
                this._setDealSmartTablePath(oSmt);
                oSmt.rebindTable(true);
            }.bind(this);
            if (oSmt.isInitialised && oSmt.isInitialised()) {
                fnRebind();
            } else if (!this._bDealSmtWaiting) {
                // SmartTable still reading metadata: bind once it is ready
                this._bDealSmtWaiting = true;
                oSmt.attachEventOnce("initialise", fnRebind);
            }
        },

        // Parameterised CDS path: /DealDetail(p_FromDate=..,p_ToDate=..,p_MoT=..)/Set
        _setDealSmartTablePath: function (oSmt) {
            var s = this._oDealFilterState || {};
            if (!s.fromDate || !s.toDate) {
                return false;
            }
            var sMot = (s.motKey && s.motKey.trim()) ? s.motKey.trim() : " ";
            oSmt.setTableBindingPath(this.getView().getModel().createKey("/DealDetail", {
                p_FromDate: this._formatODataDate(s.fromDate),
                p_ToDate:   this._formatODataDate(s.toDate),
                p_MoT:      sMot
            }) + "/Set");
            return true;
        },

        // SmartTable adds its own toolbar buttons (Copy, Settings, Export) after ours:
        // keep our Full screen button as the last button in the row
        onDealSmartTableInit: function (oEvent) {
            var oSmt = oEvent.getSource();
            this._pinSmartTableToolbar(oSmt);
            this._moveDealFullScreenLast(oSmt);
            // some SmartTable buttons are added later (e.g. Copy) - check again after each load
            oSmt.attachDataReceived(function () {
                this._moveDealFullScreenLast(oSmt);
            }, this);
        },

        _moveDealFullScreenLast: function (oSmt) {
            var oToolbar = oSmt && oSmt.getToolbar && oSmt.getToolbar();
            var oBtn = this.byId("MainPnlFra011--DlPnl2Btn049");
            if (!oToolbar || !oBtn) {
                return;
            }
            var aContent = oToolbar.getContent();
            if (aContent[aContent.length - 1] !== oBtn) {
                oToolbar.removeContent(oBtn);
                oToolbar.addContent(oBtn);
            }
        },

        // Card link press: show only this commodity's deals of one transaction type in Deal Details
        _filterDealDetailsFromCard: function (oEvent, sTxType, sLabel) {
            var oCtx = oEvent.getSource().getBindingContext("dealQtyMotData");
            var sCommodity = oCtx ? String(oCtx.getProperty("Commodity") || "").trim() : "";
            if (!sCommodity) { return; }
            this._oDealLinkFilter = { commodity: sCommodity, txType: sTxType };
            this._rebindDealSmartTable();
            // bring the Deal Details table into view
            var oDom = this.byId("MainPnlFra011--DlPnl2Pnl034");
            oDom = oDom && oDom.getDomRef();
            if (oDom && oDom.scrollIntoView) {
                oDom.scrollIntoView({ behavior: "smooth", block: "start" });
            }
            MessageToast.show(sLabel + " deals: " + sCommodity);
        },

        listPurchseDeals: function (oEvent) {
            this._filterDealDetailsFromCard(oEvent, "P", "Purchase");
        },

        listSaleDeals: function (oEvent) {
            this._filterDealDetailsFromCard(oEvent, "S", "Sale");
        },

        // Fired by the SmartTable before every load (also after sort / filter / view changes)
        onDealBeforeRebind: function (oEvent) {
            var oSmt = oEvent.getSource();
            var oBP  = oEvent.getParameter("bindingParams");
            var s    = this._oDealFilterState || {};

            if (!this._setDealSmartTablePath(oSmt)) {
                oBP.preventTableBind = true;   // no From / To date yet
                return;
            }

            // Mode: Truck = 01, Rail = 02 (blank = all)
            var sMot = (s.motKey && s.motKey.trim()) ? s.motKey.trim() : "";
            if (sMot) {
                oBP.filters.push(new Filter("ModeOfTransport", FilterOperator.EQ, sMot));
            }

            // Commodity selection: match on Commodity or Material (same rule as before)
            var aKeys = s.commodityKeys || [];
            if (aKeys.length) {
                var aOr = [];
                aKeys.forEach(function (sKey) {
                    aOr.push(new Filter("Commodity", FilterOperator.EQ, sKey));
                    aOr.push(new Filter("Material", FilterOperator.EQ, sKey));
                });
                oBP.filters.push(new Filter({ filters: aOr, and: false }));
            }

            // Card link (Purch / Sales): Commodity + Transaction Type (P / S)
            var oLink = this._oDealLinkFilter;
            if (oLink) {
                oBP.filters.push(new Filter("Commodity", FilterOperator.EQ, oLink.commodity));
                oBP.filters.push(new Filter("TransactionType", FilterOperator.EQ, oLink.txType));
            }

            // UOM selection
            var aUom = s.uomKeys || [];
            if (aUom.length) {
                oBP.filters.push(new Filter({
                    filters: aUom.map(function (sKey) { return new Filter("UOM", FilterOperator.EQ, sKey); }),
                    and: false
                }));
            }
        },

        onDealUomSelectionFinish: function (oEvent) {
            this._oDealFilterState.uomKeys = oEvent.getSource().getSelectedKeys();
            var dFrom = this._oDealFilterState.fromDate;
            var dTo   = this._oDealFilterState.toDate;
            if (dFrom && dTo) {
                this._applyDealsFilters(dFrom, dTo);
            }
        },

        // Fired by both the "From Date" and "To Date" pickers
        onDealDateRangeChange: function () {
            var oFrom = this.byId("MainPnlFra011--DlPnl1DPFrom");
            var oTo   = this.byId("MainPnlFra011--DlPnl1DPTo");
            if (!oFrom || !oTo) {
                return;
            }
            var dFrom = oFrom.getDateValue();
            var dTo   = oTo.getDateValue();

            if (dFrom && dTo && dFrom > dTo) {
                [oFrom, oTo].forEach(function (oDP) {
                    oDP.setValueState("Error");
                    oDP.setValueStateText("'From' date must not be after 'To' date.");
                });
                return;
            }
            oFrom.setValueState("None");
            oTo.setValueState("None");
            this._linkDealFromToLimits(dFrom, dTo);

            this._oDealFilterState.fromDate = dFrom;
            this._oDealFilterState.toDate   = dTo;

            if (dFrom && dTo) {
                this._loadModesOfTransport("deal", dFrom, dTo);
                this._applyDealsFilters(dFrom, dTo);
            }
        },

        // Sets the From / To Date pickers (used on start-up and on Refresh)
        _setDealFromToDates: function (dFrom, dTo) {
            var oFrom = this.byId("MainPnlFra011--DlPnl1DPFrom");
            var oTo   = this.byId("MainPnlFra011--DlPnl1DPTo");
            if (oFrom) {
                oFrom.setDateValue(dFrom);
                oFrom.setValueState("None");
            }
            if (oTo) {
                oTo.setDateValue(dTo);
                oTo.setValueState("None");
            }
            this._linkDealFromToLimits(dFrom, dTo);
        },

        // To Date cannot be before From Date; From Date cannot be after To Date
        _linkDealFromToLimits: function (dFrom, dTo) {
            var oFrom = this.byId("MainPnlFra011--DlPnl1DPFrom");
            var oTo   = this.byId("MainPnlFra011--DlPnl1DPTo");
            if (oFrom) {
                oFrom.setMaxDate(dTo || null);
            }
            if (oTo) {
                oTo.setMinDate(dFrom || null);
            }
        },

        // ── Shared From / To Date helpers (Logistics Planning, Nominations) ──
        // Sets both pickers (start-up / Refresh) and links their limits
        _setFromToDates: function (sFromId, sToId, dFrom, dTo) {
            var oFrom = this.byId(sFromId);
            var oTo   = this.byId(sToId);
            if (oFrom) {
                oFrom.setDateValue(dFrom);
                oFrom.setValueState("None");
            }
            if (oTo) {
                oTo.setDateValue(dTo);
                oTo.setValueState("None");
            }
            this._linkFromToLimits(sFromId, sToId, dFrom, dTo);
            return !!(oFrom && oTo);
        },

        // Returns { from, to } as currently shown in the two pickers
        _getFromToDates: function (sFromId, sToId) {
            var oFrom = this.byId(sFromId);
            var oTo   = this.byId(sToId);
            return {
                from: oFrom ? oFrom.getDateValue() : null,
                to:   oTo ? oTo.getDateValue() : null
            };
        },

        // Reads + validates the pickers after a change.
        // Returns { from, to, valid }; valid = false when From is after To (both shown red)
        _checkFromToDates: function (sFromId, sToId) {
            var oFrom = this.byId(sFromId);
            var oTo   = this.byId(sToId);
            var o = this._getFromToDates(sFromId, sToId);
            var aDP = [oFrom, oTo].filter(Boolean);
            if (o.from && o.to && o.from > o.to) {
                aDP.forEach(function (oDP) {
                    oDP.setValueState("Error");
                    oDP.setValueStateText("'From' date must not be after 'To' date.");
                });
                o.valid = false;
                return o;
            }
            aDP.forEach(function (oDP) {
                oDP.setValueState("None");
            });
            this._linkFromToLimits(sFromId, sToId, o.from, o.to);
            o.valid = true;
            return o;
        },

        // To Date cannot be before From Date; From Date cannot be after To Date
        _linkFromToLimits: function (sFromId, sToId, dFrom, dTo) {
            var oFrom = this.byId(sFromId);
            var oTo   = this.byId(sToId);
            if (oFrom) {
                oFrom.setMaxDate(dTo || null);
            }
            if (oTo) {
                oTo.setMinDate(dFrom || null);
            }
        },

        // ── Filter panel buttons: Reset Filters / Hide Filters (all three tabs) ──
        // Reset = back to the start-up defaults and reload (same as each tab's own refresh)
        onResetDealFilters: function () {
            this.onDealsRefresh();
            MessageToast.show("Filters reset.");
        },

        onResetPosFilters: function () {
            var oComm = this.byId("MainPnlFra013--commBox");
            if (oComm && oComm.removeAllSelectedItems) {
                oComm.removeAllSelectedItems();
            }
            this._initializeDefaultPlanningFilters();
            MessageToast.show("Filters reset.");
        },

        onResetNomFilters: function () {
            this.onNominationRefresh();
            MessageToast.show("Filters reset.");
        },

        // Hide / show a tab's filter rows. The button carries the view-model flag
        // (hideDealFilters / hidePosFilters / hideNomFilters) as custom data "flag"
        onToggleFilters: function (oEvent) {
            var sFlag = oEvent.getSource().data("flag");
            var oViewModel = this.getView().getModel("view");
            if (!sFlag || !oViewModel) {
                return;
            }
            oViewModel.setProperty("/" + sFlag, !oViewModel.getProperty("/" + sFlag));
        },

        // ── Mode of Transport dropdowns (Deals Overview + Logistics Planning) ──
        // Items come from the backend: /ModeOfTransport(p_FromDate,p_ToDate)/Set
        // (ModeOfTransport = code, e.g. "01"; ModeOfTransportDesc = text, e.g. "Road").
        // Logistics Planning also gets "All" as the first entry.
        _mModeSelects: {
            deal: { id: "MainPnlFra011--DlPnl1SgB007", path: "/DealModes", withAll: false },
            pos:  { id: "MainPnlFra013--modeSeg",      path: "/PosModes",  withAll: true }
        },

        _loadModesOfTransport: function (sTab, dFrom, dTo) {
            var oCfg = this._mModeSelects[sTab];
            var oModel = this.getView().getModel();
            var oModeModel = this.getView().getModel("ModeData");
            if (!oCfg || !oModel || !oModeModel || !dFrom || !dTo) {
                return;
            }
            this._mModeReq = this._mModeReq || {};
            var iReq = this._mModeReq[sTab] = (this._mModeReq[sTab] || 0) + 1;

            // createKey needs the service metadata: wait for it (start-up calls this early).
            // Any problem here must never stop the rest of the screen from loading.
            oModel.metadataLoaded().then(function () {
                try {
                    this._readModesOfTransport(sTab, oCfg, oModel, oModeModel, iReq, dFrom, dTo);
                } catch (e) {
                    Log.error("Could not load Mode of Transport", e);
                }
            }.bind(this));
        },

        _readModesOfTransport: function (sTab, oCfg, oModel, oModeModel, iReq, dFrom, dTo) {
            var sPath = oModel.createKey("/ModeOfTransport", {
                p_FromDate: this._formatODataDate(dFrom),
                p_ToDate:   this._formatODataDate(dTo)
            }) + "/Set";

            oModel.read(sPath, {
                success: function (oData) {
                    if (iReq !== this._mModeReq[sTab]) {
                        return;   // an older request: a newer date range is already loading
                    }
                    var aSeen = {};
                    var aModes = ((oData && oData.results) || []).reduce(function (acc, oItem) {
                        var sCode = String(oItem.ModeOfTransport || "").trim();
                        if (sCode && !aSeen[sCode]) {
                            aSeen[sCode] = true;
                            acc.push({
                                ModeOfTransport: sCode,
                                ModeOfTransportDesc: oItem.ModeOfTransportDesc || sCode
                            });
                        }
                        return acc;
                    }, []);
                    if (oCfg.withAll) {
                        aModes.unshift({ ModeOfTransport: "All", ModeOfTransportDesc: "All" });
                    }
                    oModeModel.setProperty(oCfg.path, aModes);
                    this._keepModeSelection(sTab, aModes);
                }.bind(this),
                error: function (oError) {
                    Log.error("Error loading ModeOfTransport (" + sPath + ")", oError);
                    MessageToast.show("Error loading Mode of Transport.");
                }
            });
        },

        // Keeps the chosen mode when it is still in the list; otherwise selects Road (01)
        // or the first entry, and reloads that tab's data with it
        _keepModeSelection: function (sTab, aModes) {
            var oSelect = this.byId(this._mModeSelects[sTab].id);
            if (!oSelect || !aModes.length) {
                return;
            }
            var sKey = oSelect.getSelectedKey();
            var bFound = aModes.some(function (oMode) { return oMode.ModeOfTransport === sKey; });
            if (bFound) {
                return;
            }
            var bHas01 = aModes.some(function (oMode) { return oMode.ModeOfTransport === "01"; });
            var sNewKey = bHas01 ? "01" : aModes[0].ModeOfTransport;
            oSelect.setSelectedKey(sNewKey);
            if (sTab === "deal") {
                this._oDealFilterState.motKey = this._motKeyFromSelectKey(sNewKey);
                if (this._oDealFilterState.fromDate && this._oDealFilterState.toDate) {
                    this._applyDealsFilters(this._oDealFilterState.fromDate, this._oDealFilterState.toDate);
                }
            } else {
                this._oPosFilterState.motKey = this._motKeyFromSelectKey(sNewKey);
                if (this._oPosFilterState.fromDate && this._oPosFilterState.toDate) {
                    this._applyPositionFilters(this._oPosFilterState.fromDate, this._oPosFilterState.toDate);
                }
            }
        },

        // Mode dropdown key -> code used by the filters: "01" / "02" as before,
        // "All" (or empty) = blank, any other backend code is used as it is
        _motKeyFromSelectKey: function (sKey) {
            if (sKey === "Train" || sKey === "Rail" || sKey === "02") {
                return "02";
            }
            if (sKey === "Truck" || sKey === "01") {
                return "01";
            }
            if (!sKey || sKey === "All") {
                return " ";
            }
            return sKey;
        },

        onDealModeChange: function (oEvent) {
            var sKey = oEvent.getParameter("key") || (oEvent.getParameter("item") && oEvent.getParameter("item").getKey()) || oEvent.getSource().getSelectedKey();
            // 02 = Rail, 01 = Truck, All = blank (both); other backend codes are used as they are
            this._oDealFilterState.motKey = this._motKeyFromSelectKey(sKey);

            var dFrom = this._oDealFilterState.fromDate;
            var dTo   = this._oDealFilterState.toDate;
            if (dFrom && dTo) {
                this._applyDealsFilters(dFrom, dTo);
            }
        },

        // ── Deals Overview: Material Group → Commodity ────────────────────
        _loadMaterialGroups: function () {
            var oModel = this.getOwnerComponent().getModel();
            var oView  = this.getView();
            if (!oModel) { return; }

            var MATGRP_LANGUAGE = "EN"; // SAP language key: English
            var aFilters = [new Filter("Language", FilterOperator.EQ, MATGRP_LANGUAGE)];
            var aAll     = [];
            var mVisited = {};

            var fnDone = function () {
                // Safety net in case the backend ignores $filter
                var mByGroup = {};
                var aSet = [];
                aAll.forEach(function (oRow) {
                    var sKey = String(oRow.MaterialGroup || "").trim();
                    if (!sKey || mByGroup[sKey]) { return; }
                    var sLang = String(oRow.Language || "").trim().toUpperCase();
                    if (sLang !== MATGRP_LANGUAGE && sLang !== "EN") { return; }
                    mByGroup[sKey] = true;
                    var sName = oRow.MaterialGroupText || oRow.MaterialGroupName || "";
                    aSet.push({
                        MaterialGroup:     sKey,
                        MaterialGroupName: oRow.MaterialGroupName || "",
                        MaterialGroupText: oRow.MaterialGroupText || "",
                        Language:          oRow.Language || "",
                        DisplayText:       sName || sKey
                    });
                });
                aSet.sort(function (a, b) { return a.MaterialGroup < b.MaterialGroup ? -1 : (a.MaterialGroup > b.MaterialGroup ? 1 : 0); });
                Log.debug("MaterialGroup loaded: " + aAll.length + " rows, " + aSet.length + " groups (Language " + MATGRP_LANGUAGE + ")");
                oView.getModel("MaterialGroupData").setProperty("/MaterialGroupSet", aSet);
            };

            // Reads one page; follows __next (server-side paging) via its $skiptoken
            var fnReadPage = function (sSkipToken) {
                var mUrlParams = {};
                if (sSkipToken) { mUrlParams.$skiptoken = sSkipToken; }

                oModel.read("/MaterialGroup", {
                    filters: aFilters,
                    urlParameters: mUrlParams,
                    success: function (oData) {
                        aAll = aAll.concat((oData && oData.results) ? oData.results : []);
                        var sNext = oData && oData.__next;
                        var aMatch = sNext ? /[?&]\$skiptoken=([^&]*)/.exec(sNext) : null;
                        var sNextToken = aMatch ? decodeURIComponent(aMatch[1]) : null;
                        if (sNextToken && !mVisited[sNextToken]) {
                            mVisited[sNextToken] = true;
                            fnReadPage(sNextToken);
                        } else {
                            fnDone();
                        }
                    },
                    error: function (oError) {
                        Log.error("Error loading MaterialGroup", oError);
                        MessageToast.show("Error loading Material Groups.");
                        if (aAll.length) { fnDone(); }
                    }
                });
            };

            fnReadPage(null);
        },

        // Typed text matches anywhere (case-insensitive) in the item's key, text
        // (name) or additionalText (code), so "01", "1", "pump" or "PX12" all match
        _setupCodeAndNameSearch: function (sControlId) {
            var oCombo = this.byId(sControlId);
            if (!oCombo || !oCombo.setFilterFunction) { return; }
            oCombo.setFilterFunction(function (sTerm, oItem) {
                var sQuery = String(sTerm || "").trim().toLowerCase();
                if (!sQuery) { return true; }
                var sKey  = String(oItem.getKey() || "").toLowerCase();
                var sText = String(oItem.getText() || "").toLowerCase();
                var sAdd  = String((oItem.getAdditionalText && oItem.getAdditionalText()) || "").toLowerCase();
                // also match codes without leading zeros, e.g. "1" → "01"
                var sKeyNoZeros = sKey.replace(/^0+(?=.)/, "");
                return sKey.indexOf(sQuery) !== -1 ||
                       sKeyNoZeros.indexOf(sQuery) !== -1 ||
                       sText.indexOf(sQuery) !== -1 ||
                       sAdd.indexOf(sQuery) !== -1;
            });
        },

        // Reads every page of an entity set with filters, following __next via $skiptoken
        _readAllPagesFiltered: function (sPath, aFilters) {
            var oModel = this.getOwnerComponent().getModel();
            var aAll = [];
            var mVisited = {};
            return new Promise(function (resolve, reject) {
                var fnReadPage = function (sSkipToken) {
                    var mUrlParams = {};
                    if (sSkipToken) { mUrlParams.$skiptoken = sSkipToken; }
                    oModel.read(sPath, {
                        filters: aFilters || [],
                        urlParameters: mUrlParams,
                        success: function (oData) {
                            aAll = aAll.concat((oData && oData.results) ? oData.results : []);
                            var sNext = oData && oData.__next;
                            var aMatch = sNext ? /[?&]\$skiptoken=([^&]*)/.exec(sNext) : null;
                            var sNextToken = aMatch ? decodeURIComponent(aMatch[1]) : null;
                            if (sNextToken && !mVisited[sNextToken]) {
                                mVisited[sNextToken] = true;
                                fnReadPage(sNextToken);
                            } else {
                                resolve(aAll);
                            }
                        },
                        error: reject
                    });
                };
                fnReadPage(null);
            });
        },

        // True when a deal row belongs to one of the selected commodities.
        // Commodity filter keys are MaterialDesc>Material, so match Material and Commodity.
        _dealMatchesCommodity: function (oItem, aKeys) {
            if (!aKeys || aKeys.length === 0) { return true; }
            var sMaterial  = String(oItem.Material  || "").trim();
            var sCommodity = String(oItem.Commodity || "").trim();
            return (sMaterial && aKeys.indexOf(sMaterial) !== -1) ||
                   (sCommodity && aKeys.indexOf(sCommodity) !== -1);
        },

        // Loads MaterialDesc for the selected Material Group(s) into MaterialDescData>/MaterialDescSet
        _loadMaterialDescForGroups: function (aGroupKeys) {
            var oJM = this.getView().getModel("MaterialDescData");
            var iReqId = ++this._iMatDescRequestId;

            if (!aGroupKeys || aGroupKeys.length === 0) {
                oJM.setProperty("/MaterialDescSet", []);
                return Promise.resolve([]);
            }

            var aGroupFilters = aGroupKeys.map(function (sKey) {
                return new Filter("MaterialGroup", FilterOperator.EQ, sKey);
            });
            var aFilters = [new Filter({ filters: aGroupFilters, and: false })];

            var oCommodity = this.byId("MainPnlFra011--DlPnl1Cbo011");
            if (oCommodity) { oCommodity.setBusy(true); }

            return this._readAllPagesFiltered("/MaterialDesc", aFilters).then(function (aRows) {
                if (iReqId !== this._iMatDescRequestId) { return null; } // stale
                var mSeen = {};
                var aSet = [];
                aRows.forEach(function (oRow) {
                    var sMat = String(oRow.Material || "").trim();
                    var sGrp = String(oRow.MaterialGroup || "").trim();
                    // safety net in case the backend ignores $filter
                    if (!sMat || mSeen[sMat] || aGroupKeys.indexOf(sGrp) === -1) { return; }
                    mSeen[sMat] = true;
                    aSet.push({
                        Material:      sMat,
                        MaterialGroup: sGrp,
                        MaterialName:  oRow.MaterialName || sMat
                    });
                });
                aSet.sort(function (a, b) { return a.MaterialName.localeCompare(b.MaterialName); });
                oJM.setProperty("/MaterialDescSet", aSet);
                return aSet;
            }.bind(this)).catch(function (oError) {
                Log.error("Error loading MaterialDesc", oError);
                MessageToast.show("Error loading materials for the selected Material Group.");
                if (iReqId === this._iMatDescRequestId) { oJM.setProperty("/MaterialDescSet", []); }
                return [];
            }.bind(this)).finally(function () {
                if (oCommodity && iReqId === this._iMatDescRequestId) { oCommodity.setBusy(false); }
            }.bind(this));
        },

        onDealMaterialGroupSelectionFinish: function (oEvent) {
            var oSrc = oEvent.getSource();
            var aGroupKeys = oSrc.getSelectedKeys ? oSrc.getSelectedKeys() : [];
            this._oDealFilterState.materialGroupKeys = aGroupKeys;

            this._loadMaterialDescForGroups(aGroupKeys).then(function (aSet) {
                if (aSet === null) { return; } // superseded by a newer selection
                var aAvailable = aSet.map(function (o) { return o.Material; });

                // Drop selected commodities that are not in the chosen group(s)
                var aOldKeys = this._oDealFilterState.commodityKeys || [];
                var aNewKeys = aOldKeys.filter(function (sKey) {
                    return aAvailable.indexOf(sKey) !== -1;
                });
                var oCommodity = this.byId("MainPnlFra011--DlPnl1Cbo011");
                if (oCommodity && oCommodity.setSelectedKeys) {
                    oCommodity.setSelectedKeys(aNewKeys);
                }

                if (aNewKeys.length !== aOldKeys.length) {
                    this._oDealFilterState.commodityKeys = aNewKeys;
                    var dFrom = this._oDealFilterState.fromDate;
                    var dTo   = this._oDealFilterState.toDate;
                    if (dFrom && dTo) {
                        this._applyDealsFilters(dFrom, dTo);
                    }
                }
            }.bind(this));
        },

        onDealCommoditySelectionFinish: function (oEvent) {
            var aSelectedKeys = oEvent.getSource().getSelectedKeys ? oEvent.getSource().getSelectedKeys() : [];
            this._oDealFilterState.commodityKeys = aSelectedKeys;

            var dFrom = this._oDealFilterState.fromDate;
            var dTo   = this._oDealFilterState.toDate;
            if (dFrom && dTo) {
                this._applyDealsFilters(dFrom, dTo);
            }
        },

onNominationRefresh: function () {


    // =====================================================
    // 1. Calculate the ORIGINAL default date range
    //    Same logic as app initial load
    // =====================================================

    var dToday = new Date();

    var dFromDate = new Date(dToday);

    dFromDate.setMonth(
        dFromDate.getMonth() - 1
    );


    // =====================================================
    // 2. RESET NOMINATION FILTER STATE
    // =====================================================

    this._oNomFilterState = {
        fromDate: dFromDate,
        toDate: dToday,
        dealId: "",
        nominationId: "",
        commodity: "",
        location: "",
        status: ""
    };


    // =====================================================
    // 3. RESET DATE RANGE IN UI
    // =====================================================

    this._setFromToDates("MainPnlFra015--NomPnl1DPFrom", "MainPnlFra015--NomPnl1DPTo", dFromDate, dToday);


    // =====================================================
    // 4. RESET DEAL NUMBER INPUT
    // =====================================================

    var oDealInput = this.byId(
        "MainPnlFra015--NomPnl1Inp005"
    );

    if (oDealInput) {
        oDealInput.setValue("");
    }


    // =====================================================
    // 5. RESET NOMINATION ID INPUT
    // =====================================================

    var oNominationInput = this.byId(
        "MainPnlFra015--NomPnl1Inp008"
    );

    if (oNominationInput) {
        oNominationInput.setValue("");
    }


    // =====================================================
    // 6. RESET COMMODITY DROPDOWN
    // =====================================================

    var oCommoditySelect = this.byId(
        "MainPnlFra015--NomPnl1Sel018"
    );

    if (oCommoditySelect) {
        oCommoditySelect.setSelectedKey("");
    }


    // =====================================================
    // 7. RESET LOCATION DROPDOWN
    // =====================================================

    var oLocationSelect = this.byId(
        "MainPnlFra015--NomPnl1Sel025"
    );

    if (oLocationSelect) {
        oLocationSelect.setSelectedKey("");
    }


    // =====================================================
    // 8. RESET STATUS DROPDOWN
    // =====================================================

    var oStatusSelect = this.byId(
        "MainPnlFra015--NomPnl1Sel033"
    );

    if (oStatusSelect) {
        oStatusSelect.setSelectedKey("");
    }


    // =====================================================
    // 9. CLEAR CURRENT NOMINATION DATA
    // =====================================================

    this._aNominationResults = [];

    var oNomModel = this.getView().getModel(
        "NomDetailsData"
    );

    if (oNomModel) {

        oNomModel.setProperty(
            "/NomDetailsSet",
            []
        );

    }


    // =====================================================
    // 10. LOAD NOMINATION DATA WITH DEFAULT DATE RANGE
    // =====================================================

    this._applyNominationFilters(
        dFromDate,
        dToday
    );


    // =====================================================
    // 11. LOAD TICKET DATA WITH DEFAULT DATE RANGE
    // =====================================================

    this._applyTicketFilters(
        dFromDate,
        dToday
    );


    Log.debug("Nomination filters reset to default:", [dFromDate, dToday].join(" "));

},

onTicketRefresh: function () {


    // =====================================================
    // 1. Calculate INITIAL / DEFAULT date range
    //    From = Today - 1 month
    //    To   = Today
    // =====================================================

    var dToday = new Date();

    var dFromDate = new Date(dToday);

    dFromDate.setMonth(
        dFromDate.getMonth() - 1
    );


    // =====================================================
    // 2. Reset date range in UI
    // =====================================================

    this._setFromToDates("MainPnlFra015--NomPnl1DPFrom", "MainPnlFra015--NomPnl1DPTo", dFromDate, dToday);


    // =====================================================
    // 3. Update filter state
    // =====================================================

    this._oNomFilterState.fromDate = dFromDate;
    this._oNomFilterState.toDate = dToday;


    // =====================================================
    // 4. Clear existing Ticket Details data
    // =====================================================

    var oTicketModel = this.getView().getModel(
        "TicketDetailsData"
    );

    if (oTicketModel) {

        oTicketModel.setProperty(
            "/TicketDetailsSet",
            []
        );

    }


    // =====================================================
    // 5. Reload Ticket Details using DEFAULT dates
    // =====================================================

    this._applyTicketFilters(
        dFromDate,
        dToday
    );


    Log.debug("Ticket Details refreshed with default date range:", [dFromDate, dToday].join(" "));

},


onDealsRefresh: function () {


    // =====================================================
    // 1. Calculate INITIAL / DEFAULT date range
    //    From = Today - 1 month
    //    To   = Today
    // =====================================================

    var dToday = new Date();

    var dFromDate = new Date(dToday);

    dFromDate.setMonth(
        dFromDate.getMonth() - 1
    );


    // =====================================================
    // 2. RESET DEAL FILTER STATE
    // =====================================================

    this._oDealFilterState.fromDate = dFromDate;
    this._oDealFilterState.toDate = dToday;

    // Default Mode = Truck
    this._oDealFilterState.motKey = "01";

    // Remove commodity / material group filter
    this._oDealFilterState.commodityKeys = [];
    this._oDealFilterState.materialGroupKeys = [];
    this._oDealFilterState.uomKeys = [];
    var oUomCbo = this.byId("MainPnlFra011--DlPnl1CboUom");
    if (oUomCbo) { oUomCbo.removeAllSelectedItems(); }

    var oMatGrp = this.byId("MainPnlFra011--_IDGenMultiComboBox");
    if (oMatGrp && oMatGrp.removeAllSelectedItems) {
        oMatGrp.removeAllSelectedItems();
    }
    this._iMatDescRequestId++; // discard any pending MaterialDesc read
    this.getView().getModel("MaterialDescData").setProperty("/MaterialDescSet", []);


    // =====================================================
    // 3. RESET DATE RANGE IN UI
    // =====================================================

    // From / To Date pickers back to the default range
    this._setDealFromToDates(dFromDate, dToday);


    // =====================================================
    // 4. RESET MODE TO TRUCK
    // =====================================================

    var oMode = this.byId(
        "MainPnlFra011--DlPnl1SgB007"
    );

    if (oMode) {
        oMode.setSelectedKey("01");
    }
    this._loadModesOfTransport("deal", dFromDate, dToday);


    // =====================================================
    // 5. RESET COMMODITY SELECTION
    // =====================================================

    // IMPORTANT:
    // Replace this ID with your actual Deals commodity
    // MultiComboBox / Select ID if different.

    var oCommodity = this.byId(
        "MainPnlFra011--DlPnl1Cbo011"
    );

    if (oCommodity) {

        if (oCommodity.removeAllSelectedItems) {
            oCommodity.removeAllSelectedItems();
        }

        if (oCommodity.setSelectedKey) {
            oCommodity.setSelectedKey("");
        }

    }


    // =====================================================
    // 6. CLEAR EXISTING DEAL DATA
    // =====================================================

    var oMonthModel = this.getView().getModel(
        "MonthData"
    );

    if (oMonthModel) {
        oMonthModel.setProperty(
            "/MonthSet",
            []
        );
    }


    var oDealQtyModel = this.getView().getModel(
        "dealQtyMotData"
    );

    if (oDealQtyModel) {
        oDealQtyModel.setProperty(
            "/DealQtyMotSet",
            []
        );
    }


    var oDealDetailModel = this.getView().getModel(
        "DealDetailData"
    );

    if (oDealDetailModel) {

        oDealDetailModel.setProperty(
            "/DealDetailSet",
            []
        );

        oDealDetailModel.setProperty(
            "/hasMore",
            false
        );
    }


    // Reset pagination state
    this._sNextDealUrl = null;
    this._aAllDealResults = [];
    this._aDealBuffer = [];


    // =====================================================
    // 7. LOAD DEALS WITH DEFAULT DATE RANGE
    // =====================================================

    this._applyDealsFilters(
        dFromDate,
        dToday
    );


    Log.debug("Deals refreshed with default filters:", {
            fromDate: dFromDate,
            toDate: dToday,
            mode: "All",
            commodity: []
        });

},



        // Fired by both the "From Date" and "To Date" pickers
        onNominationDateRangeChange: function () {

    var oNomDates = this._checkFromToDates("MainPnlFra015--NomPnl1DPFrom", "MainPnlFra015--NomPnl1DPTo");

    var dFromDate = oNomDates.from;

    var dToDate = oNomDates.to;


    // =====================================================
    // Validate dates
    // =====================================================

    if (!dFromDate || !dToDate) {
        return;
    }


    if (!oNomDates.valid) {
        return;
    }


    // =====================================================
    // Store selected date range
    // =====================================================

    this._oNomFilterState.fromDate =
        dFromDate;

    this._oNomFilterState.toDate =
        dToDate;


    Log.debug("Nomination Date Range Changed:", [dFromDate, dToDate].join(" "));


    // =====================================================
    // Load Nomination Details
    // =====================================================

    this._applyNominationFilters(
        dFromDate,
        dToDate
    );


    // =====================================================
    // Load Ticket Details
    // =====================================================

    this._applyTicketFilters(
        dFromDate,
        dToDate
    );

},

_sortNominationsNewestFirst: function (a, b) {
    if (!a && !b) { return 0; }
    if (!a) { return 1; }
    if (!b) { return -1; }

    // 1. Prioritize newly created nominations from active session
    var aLastKeys = this._aLastCreatedNominationKeys || [];
    if (aLastKeys.length > 0) {
        var sKeyA = String(a.NominationKey || "").trim();
        var sKeyB = String(b.NominationKey || "").trim();
        var iIdxA = aLastKeys.indexOf(sKeyA);
        var iIdxB = aLastKeys.indexOf(sKeyB);

        if (iIdxA !== -1 && iIdxB === -1) {
            return -1;
        }
        if (iIdxA === -1 && iIdxB !== -1) {
            return 1;
        }
        if (iIdxA !== -1 && iIdxB !== -1 && iIdxA !== iIdxB) {
            return iIdxA - iIdxB;
        }
    }

    // 2. Creation timestamp/date descending if present
    var vDateA = a.CreatedAt || a.CreatedOn || a.CreationDate || a.Erdat || a.CreateDate;
    var vDateB = b.CreatedAt || b.CreatedOn || b.CreationDate || b.Erdat || b.CreateDate;
    if (vDateA && vDateB) {
        var tA = vDateA instanceof Date ? vDateA.getTime() : new Date(vDateA).getTime();
        var tB = vDateB instanceof Date ? vDateB.getTime() : new Date(vDateB).getTime();
        if (!isNaN(tA) && !isNaN(tB) && tA !== tB) {
            return tB - tA;
        }
    }

    // 3. NominationKey DESCENDING (numeric / natural sort)
    var sNomA = String(a.NominationKey || "").trim();
    var sNomB = String(b.NominationKey || "").trim();

    if (sNomA !== sNomB) {
        var nNumA = Number(sNomA);
        var nNumB = Number(sNomB);
        if (!isNaN(nNumA) && !isNaN(nNumB) && sNomA !== "" && sNomB !== "") {
            var nDiff = nNumB - nNumA;
            if (nDiff !== 0) {
                return nDiff;
            }
        }
        var nComp = sNomB.localeCompare(sNomA, undefined, { numeric: true, sensitivity: "base" });
        if (nComp !== 0) {
            return nComp;
        }
    }

    // 4. Same NominationKey -> sort by NominationItem ASCENDING
    var sItemA = String(a.NominationItem || "").trim();
    var sItemB = String(b.NominationItem || "").trim();
    if (sItemA !== sItemB) {
        var nItemNumA = Number(sItemA);
        var nItemNumB = Number(sItemB);
        if (!isNaN(nItemNumA) && !isNaN(nItemNumB) && sItemA !== "" && sItemB !== "") {
            var nItemDiff = nItemNumA - nItemNumB;
            if (nItemDiff !== 0) {
                return nItemDiff;
            }
        }
        return sItemA.localeCompare(sItemB, undefined, { numeric: true, sensitivity: "base" });
    }

    return 0;
},

_sortTicketsNewestFirst: function (a, b) {
    if (!a && !b) { return 0; }
    if (!a) { return 1; }
    if (!b) { return -1; }

    // 1. Prioritize newly created tickets from active session (TicketKey or Ext. Ticket No)
    var aLastKeys = this._aLastCreatedTicketKeys || [];
    if (aLastKeys.length > 0) {
        var fnIdx = function (oRow) {
            var iKey = aLastKeys.indexOf(String(oRow.TicketKey || "").trim());
            return iKey !== -1 ? iKey : aLastKeys.indexOf(String(oRow.TicketExtNumber || "").trim());
        };
        var iIdxA = fnIdx(a);
        var iIdxB = fnIdx(b);

        if (iIdxA !== -1 && iIdxB === -1) {
            return -1;
        }
        if (iIdxA === -1 && iIdxB !== -1) {
            return 1;
        }
        if (iIdxA !== -1 && iIdxB !== -1 && iIdxA !== iIdxB) {
            return iIdxA - iIdxB;
        }
    }

    // 2. TicketKey DESCENDING (numeric / natural sort)
    var sKeyA = String(a.TicketKey || "").trim();
    var sKeyB = String(b.TicketKey || "").trim();

    if (sKeyA !== sKeyB) {
        var nNumA = Number(sKeyA);
        var nNumB = Number(sKeyB);
        if (!isNaN(nNumA) && !isNaN(nNumB) && sKeyA !== "" && sKeyB !== "") {
            var nDiff = nNumB - nNumA;
            if (nDiff !== 0) {
                return nDiff;
            }
        }
        var nComp = sKeyB.localeCompare(sKeyA, undefined, { numeric: true, sensitivity: "base" });
        if (nComp !== 0) {
            return nComp;
        }
    }

    // 3. Same TicketKey -> sort by TicketItem ASCENDING
    var sItemA = String(a.TicketItem || "").trim();
    var sItemB = String(b.TicketItem || "").trim();
    if (sItemA !== sItemB) {
        return sItemA.localeCompare(sItemB, undefined, { numeric: true, sensitivity: "base" });
    }

    return 0;
},

_filterNominationTable: function () {
    // The Nominations filters (Deal ID, Nomination ID, Commodity, Location, Status) are now
    // sent to the server by the Nominations Details SmartTable - just reload it
    this._rebindSmartTable("NomPnl2Smt070");
},



onNominationSearch: function (oEvent) {

    // =====================================================
    // Get Deal ID
    // =====================================================

    var oDealInput = this.byId(
        "MainPnlFra015--NomPnl1Inp005"
    );

    var sDealId = oDealInput
        ? oDealInput.getValue().trim()
        : "";


    // =====================================================
    // Get Nomination ID
    // =====================================================

    var oNominationInput = this.byId(
        "MainPnlFra015--NomPnl1Inp008"
    );

    var sNominationId = oNominationInput
        ? oNominationInput.getValue().trim()
        : "";


    // =====================================================
    // Store values in filter state
    // =====================================================

    this._oNomFilterState.dealId =
        sDealId;

    this._oNomFilterState.nominationId =
        sNominationId;


    // =====================================================
    // Apply ALL nomination filters
    // =====================================================

    this._filterNominationTable();


    Log.debug("Nomination Search:", ["Deal ID =", sDealId, "Nomination ID =", sNominationId].join(" "));
},

onNominationDropdownChange: function (oEvent) {

    var oSelect = oEvent.getSource();

    var sSelectedKey =
        oSelect.getSelectedKey();


    // =====================================================
    // Commodity
    // =====================================================

    if (
        oSelect.getId().indexOf(
            "NomPnl1Sel018"
        ) !== -1
    ) {

        this._oNomFilterState.commodity =
            sSelectedKey;
    }


    // =====================================================
    // Location
    // =====================================================

    else if (
        oSelect.getId().indexOf(
            "NomPnl1Sel025"
        ) !== -1
    ) {

        this._oNomFilterState.location =
            sSelectedKey;
    }


    // =====================================================
    // Status
    // =====================================================

    else if (
        oSelect.getId().indexOf(
            "NomPnl1Sel033"
        ) !== -1
    ) {

        this._oNomFilterState.status =
            sSelectedKey;
    }


    // =====================================================
    // Apply ALL nomination filters
    // =====================================================

    this._filterNominationTable();


    Log.debug("Nomination Dropdown Changed:", [sSelectedKey, this._oNomFilterState].join(" "));
},
    





_readAllODataPages: function (sPath) {

    var oModel = this.getView().getModel() || this.getOwnerComponent().getModel();
    var aAllResults = [];
    var oVisited = {};

    // Query options of a __next link that must be sent with the next page
    // (e.g. $skiptoken, $skip, $top). $format / sap-client are added by the model.
    var fnNextUrlParams = function (sNext) {
        var mParams = {};
        var iQ = sNext.indexOf("?");
        if (iQ === -1) { return mParams; }
        sNext.substring(iQ + 1).split("&").forEach(function (sPair) {
            if (!sPair) { return; }
            var iEq = sPair.indexOf("=");
            var sName = decodeURIComponent(iEq === -1 ? sPair : sPair.substring(0, iEq));
            var sVal  = iEq === -1 ? "" : decodeURIComponent(sPair.substring(iEq + 1).replace(/\+/g, " "));
            if (sName === "$format" || sName === "sap-client") { return; }
            mParams[sName] = sVal;
        });
        return mParams;
    };

    return new Promise(function (resolve, reject) {

        // Always re-read the ORIGINAL path; only the paging options change.
        // (Passing the raw __next URL as a path breaks for relative links and
        // re-encodes the datetime'...' key parameters.)
        var readPage = function (mUrlParams) {

            var sKey = JSON.stringify(mUrlParams || {});
            if (oVisited[sKey]) {
                Log.error("Duplicate OData page detected:", sPath + " " + sKey);
                resolve(aAllResults);
                return;
            }
            oVisited[sKey] = true;

            oModel.read(sPath, {
                urlParameters: mUrlParams || {},
                success: function (oData) {
                    var aPageResults = (oData && oData.results) ? oData.results : [];
                    aAllResults = aAllResults.concat(aPageResults);
                    Log.debug("Current page: " + aPageResults.length + " | Total loaded: " + aAllResults.length);

                    var mNext = (oData && oData.__next) ? fnNextUrlParams(oData.__next) : null;
                    if (mNext && Object.keys(mNext).length > 0) {
                        Log.debug("Backend returned __next:", oData.__next);
                        readPage(mNext);
                    } else {
                        Log.debug("All OData pages loaded. Total:", String(aAllResults.length));
                        resolve(aAllResults);
                    }
                },
                error: function (oError) {
                    Log.error("Error while loading OData page:", oError);
                    reject(oError);
                }
            });
        };

        readPage(null);
    });
},

        // ── Deals Overview: OData reads (DealQtyMot, DealDetail) ─
        // UOM value help: parameterized CDS view /UnitOfMeasure(p_FromDate,p_ToDate)/Set
        _loadUom: function (dFrom, dTo) {
            var oModel = this.getView().getModel();
            var oUom   = this.getView().getModel("UomData");

            var sPath;
            try {
                sPath = oModel.createKey("/UnitOfMeasure", {
                    p_FromDate: this._formatODataDate(dFrom),
                    p_ToDate:   this._formatODataDate(dTo)
                }) + "/Set";
            } catch (e) {
                Log.error("UOM createKey failed: " + e.message);
                return;
            }
            oModel.read(sPath, {
                success: function (oData) {
                    var aRows = oData.results || [];
                    // the service spells the unit field differently per view, so normalise to UOM
                    var mSeen = {};
                    var aSet  = [];
                    aRows.forEach(function (o) {
                        var sUom = String(o.UOM || o.Uom || o.MEINS || o.MSEHI || o.UnitOfMeasure || "").trim();
                        if (!sUom || mSeen[sUom]) { return; }
                        mSeen[sUom] = true;
                        aSet.push({ UOM: sUom });
                    });
                    oUom.setProperty("/UnitOfMeasureSet", aSet);
                },
                error: function (oErr) { Log.error("UnitOfMeasure read failed", oErr && oErr.message); }
            });
        },

        _applyDealsFilters: function (dFrom, dTo) {
            this._oDealLinkFilter = null;   // card link filter is dropped when the main filters change
            this._loadUom(dFrom, dTo);
            var sMotKey        = this._oDealFilterState.motKey;
            var iRequestId     = ++this._iDealsRequestId;
            var aCommodityKeys = this._oDealFilterState.commodityKeys || [];
            var oModel         = this.getView().getModel();
            var oView          = this.getView();

            oView.setBusy(true);

            var sFormattedFrom = this._formatODataDate(dFrom);
            var sFormattedTo   = this._formatODataDate(dTo);

            var iCompleted = 0;
            var iTotal     = 2;   // DealQtyMot + UniqDealCmdty (Deal Details is the SmartTable)
            var checkDone  = function () {
                iCompleted++;
                if (iCompleted === iTotal) { oView.setBusy(false); }
            };

            // 1. UniqDealCmdty – NOT used by Deals Overview any more (its Commodity filter
            //    comes from MaterialDesc, see _loadMaterialDescForGroups). Still read here
            //    because it fills the Logistics Planning Material filter (commBox).
            var UcmKeyPath = oModel.createKey("/UniqDealCmdty", {
                p_FromDate: sFormattedFrom,
                p_ToDate:   sFormattedTo
            }) + "/Set";

            oModel.read(UcmKeyPath, {
                success: function (oData) {
                    if (iRequestId !== this._iDealsRequestId) {
                        checkDone();
                        return;
                    }
                    var aResults = (oData && oData.results)
                        ? oData.results
                        : (Array.isArray(oData) ? oData : [oData]);
                    aResults = aResults.filter(function (oItem) {
                        return oItem.Commodity && String(oItem.Commodity).trim() !== "";
                    });
                    var oJM = oView.getModel("UniqDealCmdtyData");
                    if (oJM) { oJM.setProperty("/UniqDealCmdtySet", aResults); }
                    checkDone();
                }.bind(this),
                error: function () { checkDone(); MessageToast.show("Error loading UniqDealCmdty."); }
            });

            // 2. DealQtyMot
            var dqKeyPath = oModel.createKey("/DealQtyMot", {
                p_FromDate: sFormattedFrom,
                p_ToDate:   sFormattedTo,
                p_MoT:      (sMotKey && sMotKey.trim()) ? sMotKey.trim() : " "
            }) + "/Set";

            oModel.read(dqKeyPath, {
                success: function (oData) {
                    if (iRequestId !== this._iDealsRequestId) {
                        checkDone();
                        return;
                    }
                    var aResults = (oData && oData.results) ? oData.results : (Array.isArray(oData) ? oData : [oData]);
                    if (aCommodityKeys.length > 0) {
                        aResults = aResults.filter(function (oItem) {
                            return this._dealMatchesCommodity(oItem, aCommodityKeys);
                        }.bind(this));
                    }
                    var aUomKeys = this._oDealFilterState.uomKeys || [];
                    if (aUomKeys.length > 0) {
                        aResults = aResults.filter(function (oItem) {
                            return oItem.UOM === undefined || aUomKeys.indexOf(String(oItem.UOM).trim()) !== -1;
                        });
                    }
                    if (sMotKey === "01") {
                        // Truck = Road / 01
                        aResults = aResults.filter(function (oItem) {
                            var sMotField = oItem.MOT || oItem.ModeOfTransport || oItem.MoT || oItem.Mode;
                            if (sMotField === undefined) { return true; }
                            var sVal = String(sMotField).trim().toLowerCase();
                            return sVal === "road" || sVal === "truck" || sVal === "01";
                        });
                    } else if (sMotKey === "02") {
                        // Rail = Rail / 02
                        aResults = aResults.filter(function (oItem) {
                            var sMotField = oItem.MOT || oItem.ModeOfTransport || oItem.MoT || oItem.Mode;
                            if (sMotField === undefined) { return true; }
                            var sVal = String(sMotField).trim().toLowerCase();
                            return sVal === "rail" || sVal === "train" || sVal === "02";
                        });
                    }

                    // Group results by ScheduleMonth
                    var mMonthGroups = {};
                    aResults.forEach(function (oItem) {
                        var sMonth = String(oItem.ScheduleMonth || "");
                        if (!mMonthGroups[sMonth]) {
                            mMonthGroups[sMonth] = {
                                ScheduleMonth: sMonth,
                                Commodities: []
                            };
                        }
                        mMonthGroups[sMonth].Commodities.push(oItem);
                    });

                    var aGroupedResults = Object.keys(mMonthGroups).map(function (sKey) {
                        return mMonthGroups[sKey];
                    }).sort(function (a, b) {
                        return parseInt(a.ScheduleMonth, 10) - parseInt(b.ScheduleMonth, 10);
                    });

                    var oJM = oView.getModel("dealQtyMotData");
                    if (oJM) { oJM.setProperty("/DealQtyMotSet", aGroupedResults); }
                    checkDone();
                }.bind(this),
                error: function () { checkDone(); MessageToast.show("Error loading DealQtyMot."); }
            });

          // 3. DealDetail - now loaded by the Deal Details SmartTable (see onDealBeforeRebind)
            this._rebindDealSmartTable();
        },


        // ══════════════════════════════════════════════════════════════════════
        //  LOGISTICS PLANNING TAB — Filter Handlers
        // ══════════════════════════════════════════════════════════════════════


onMatchPosRefresh: function () {

    var oView = this.getView();

    var dFrom = this._oPosFilterState.fromDate;
    var dTo = this._oPosFilterState.toDate;

    if (!dFrom || !dTo) {
        var oPosDates = this._getFromToDates("MainPnlFra013--posFromDp", "MainPnlFra013--posToDp");
        dFrom = oPosDates.from;
        dTo   = oPosDates.to;
    }

    if (!dFrom || !dTo) {
        MessageToast.show("Please select a valid date range.");
        return;
    }

    var oMatchModel =
        oView.getModel("MatchPosData");

    if (oMatchModel) {
        oMatchModel.setProperty(
            "/MatchPosSet",
            []
        );
    }

    this._applyPositionFilters(
        dFrom,
        dTo
    );

    MessageToast.show(
        "Matched Positions refreshed."
    );
},
      
onMonthRefresh: function () {


    var oView = this.getView();

    // =====================================================
    // 1. Get current date range from filter state
    // =====================================================

    var dFrom = this._oPosFilterState.fromDate;
    var dTo   = this._oPosFilterState.toDate;


    // =====================================================
    // 2. If filter state is empty, get dates from UI
    // =====================================================

    if (!dFrom || !dTo) {

        var oPosDates = this._getFromToDates("MainPnlFra013--posFromDp", "MainPnlFra013--posToDp");
        dFrom = oPosDates.from;
        dTo   = oPosDates.to;
    }


    // =====================================================
    // 3. Validate date range
    // =====================================================

    if (!dFrom || !dTo) {

        MessageToast.show(
            "Please select a valid date range."
        );

        return;
    }


    // =====================================================
    // 4. Clear current Monthly Planning Summary data
    // =====================================================

    var oMonthModel =
        oView.getModel("PosSmryData");

    if (oMonthModel) {

        oMonthModel.setProperty(
            "/PosSmrySet",
            []
        );

    }


    // =====================================================
    // 5. Reload PositionsSummary from backend
    // =====================================================

    this._applyPositionFilters(
        dFrom,
        dTo
    );


    Log.debug("Monthly Planning Summary refreshed:", {
            fromDate: dFrom,
            toDate: dTo,
            mode: this._oPosFilterState.motKey,
            commodity: this._oPosFilterState.commodityKeys
        });

},


onPlanningDetailRefresh: function () {


    var oView = this.getView();

    // Get current Planning Detail filter values
    var dFrom = this._oPosFilterState.fromDate;
    var dTo   = this._oPosFilterState.toDate;

    // If filter state is not available, get dates from UI
    if (!dFrom || !dTo) {

        var oPosDates = this._getFromToDates("MainPnlFra013--posFromDp", "MainPnlFra013--posToDp");
        dFrom = oPosDates.from;
        dTo   = oPosDates.to;
    }

    // Validate dates
    if (!dFrom || !dTo) {

        MessageToast.show(
            "Please select a valid date range."
        );

        return;
    }

    // ---------------------------------------------------------
    // Clear existing Planning Detail table data
    // ---------------------------------------------------------

    var oEntModel = oView.getModel("EntDetailData");

    if (oEntModel) {
        oEntModel.setProperty(
            "/EntDetailSet",
            []
        );
    }


    var oOblModel = oView.getModel("OblDetailData");

    if (oOblModel) {
        oOblModel.setProperty(
            "/OblDetailSet",
            []
        );
    }


    var oTotalModel = oView.getModel("TotalSummaryData");

    if (oTotalModel) {
        oTotalModel.setProperty(
            "/TotalSummarySet",
            []
        );
    }


 var oMonthModel =
    oView.getModel("PosSmryData");

if (oMonthModel) {

    oMonthModel.setProperty(
        "/PosSmrySet",
        []
    );

}

    var oMatchModel = oView.getModel("MatchPosData");

    if (oMatchModel) {
        oMatchModel.setProperty(
            "/MatchPosSet",
            []
        );
    }


    // ---------------------------------------------------------
    // Reload Planning Detail using CURRENT filters
    // ---------------------------------------------------------

    this._applyPositionFilters(
        dFrom,
        dTo
    );


    Log.debug("Planning Detail refreshed with current filters:", {
            fromDate: dFrom,
            toDate: dTo,
            mode: this._oPosFilterState.motKey,
            commodity: this._oPosFilterState.commodityKeys
        });

},


        // Fired by both the "From Date" and "To Date" pickers
        onPosDateRangeChange: function () {
            var oDates = this._checkFromToDates("MainPnlFra013--posFromDp", "MainPnlFra013--posToDp");
            if (!oDates.valid) {
                return;
            }
            var dFrom = oDates.from;
            var dTo   = oDates.to;
            this._oPosFilterState.fromDate = dFrom;
            this._oPosFilterState.toDate   = dTo;

            if (dFrom && dTo) {
                this._loadModesOfTransport("pos", dFrom, dTo);
                this._applyPositionFilters(dFrom, dTo);
            }
        },



        onPosModeChange: function (oEvent) {
            var sKey = oEvent.getParameter("key") || (oEvent.getParameter("item") && oEvent.getParameter("item").getKey()) || oEvent.getSource().getSelectedKey();
            // 02 = Rail, 01 = Truck, All = blank (all modes); other backend codes are used as they are
            this._oPosFilterState.motKey = this._motKeyFromSelectKey(sKey);

            var dFrom = this._oPosFilterState.fromDate;
            var dTo   = this._oPosFilterState.toDate;
            if (dFrom && dTo) {
                this._applyPositionFilters(dFrom, dTo);
            }
        },

        onPosCommoditySelectionFinish: function (oEvent) {
            var aSelectedKeys = oEvent.getSource().getSelectedKeys ? oEvent.getSource().getSelectedKeys() : [];
            this._oPosFilterState.commodityKeys = aSelectedKeys;

            var dFrom = this._oPosFilterState.fromDate;
            var dTo   = this._oPosFilterState.toDate;
            if (dFrom && dTo) {
                this._applyPositionFilters(dFrom, dTo);
            }
        },

        // ── Logistics Planning: OData reads (EntDetails, OblDetails, TotalSummary, PositionsSummary, MatchPosSet)
        _applyPositionFilters: function (dFrom, dTo) {
            if (!dFrom || !dTo) {
                dFrom = this._oPosFilterState.fromDate;
                dTo   = this._oPosFilterState.toDate;
            }
            if (!dFrom || !dTo) {
                return;
            }

            var sMotKey        = this._oPosFilterState.motKey || " ";
            var aCommodityKeys = this._oPosFilterState.commodityKeys || [];
            var sCommodity     = aCommodityKeys.join(",");
            var oModel         = this.getView().getModel();
            var oView          = this.getView();

            oView.setBusy(true);

            var sFormattedFrom = this._formatODataDate(dFrom);
            var sFormattedTo   = this._formatODataDate(dTo);

            var iCompleted = 0;
            var iTotal     = 2;   // PlanQtyMot + TotalSummary (the tables below are SmartTables)

            // Supply, Demand, Monthly Planning Summary and Matched Positions are SmartTables:
            // remember the dates and reload them (filters are added in onSmartTableBeforeRebind)
            this._oPosSmtDates = { from: dFrom, to: dTo };
            ["entSmt", "oblSmt", "monthSmt", "matchSmt"].forEach(this._rebindSmartTable, this);
            var checkDone  = function () {
                iCompleted++;
                if (iCompleted === iTotal) { oView.setBusy(false); }
            };

            // Helper to filter results by commodity and MoT
            var filterByCmdtyAndMot = function (aItems) {
                var aRes = (aItems && aItems.results) ? aItems.results : (Array.isArray(aItems) ? aItems : [aItems]);
                if (aCommodityKeys.length > 0) {
                    aRes = aRes.filter(function (oItem) {
                        return aCommodityKeys.indexOf(oItem.Commodity) !== -1;
                    });
                }
                if (sMotKey === "01") {
                    // Truck = Road / Truck / 01
                    aRes = aRes.filter(function (oItem) {
                        var sMotField = oItem.ModeOfTransport || oItem.ModeOfTransportText || oItem.MOT || oItem.MoT || oItem.Mode;
                        if (sMotField === undefined) { return true; }
                        var sVal = String(sMotField).trim().toLowerCase();
                        return sVal === "road" || sVal === "truck" || sVal === "01" || sVal.indexOf("road") !== -1 || sVal.indexOf("truck") !== -1;
                    });
                } else if (sMotKey === "02") {
                    // Rail = Rail / Train / 02
                    aRes = aRes.filter(function (oItem) {
                        var sMotField = oItem.ModeOfTransport || oItem.ModeOfTransportText || oItem.MOT || oItem.MoT || oItem.Mode;
                        if (sMotField === undefined) { return true; }
                        var sVal = String(sMotField).trim().toLowerCase();
                        return sVal === "rail" || sVal === "train" || sVal === "02" || sVal.indexOf("rail") !== -1 || sVal.indexOf("train") !== -1;
                    });
                }
                return aRes;
            };
            // 0. PlanQtyMot — the CDS view has 4 parameters; all must be in the key
            var PlanQtyMotPath = oModel.createKey("/PlanQtyMot", {
                p_FromDate:  sFormattedFrom,
                p_ToDate:    sFormattedTo,
                p_commodity: sCommodity,
                p_MoT:       (sMotKey && sMotKey.trim()) ? sMotKey.trim() : " "
            }) + "/Set";

            oModel.read(PlanQtyMotPath, {
                success: function (oData) {
                    var aResults = filterByCmdtyAndMot(oData);
                    var oJM = oView.getModel("PlanQtyMotData");
                    if (oJM) { oJM.setProperty("/PlanQtyMotSet", aResults); }
                    checkDone();
                },
                error: function (oError) {
                    checkDone();
                    Log.error("Error loading PlanQtyMot (" + PlanQtyMotPath + ")", oError);
                    MessageToast.show("Error loading PlanQtyMot.");
                }
            });

            // 1. EntDetails + 2. OblDetails - now the Supply / Demand SmartTables
            // 3. TotalSummary
            var TSKeyPath = oModel.createKey("/TotalSummary", {
                p_FromDate:  sFormattedFrom,
                p_ToDate:    sFormattedTo,
                p_commodity: sCommodity
            }) + "/Set";

            oModel.read(TSKeyPath, {
                success: function (oData) {
                    var aResults = filterByCmdtyAndMot(oData);
                    var oJM = oView.getModel("TotalSummaryData");
                    if (oJM) { oJM.setProperty("/TotalSummarySet", aResults); }
                    checkDone();
                },
                error: function () { checkDone(); MessageToast.show("Error loading TotalSummary."); }
            });
            // 4. PositionsSummary + 5. MatchConfirm - now the Monthly Planning Summary / Matched Positions SmartTables
        },


_applyNominationFilters: function (dFrom, dTo) {
    if (!dFrom || !dTo) {
        dFrom = this._oNomFilterState && this._oNomFilterState.fromDate;
        dTo   = this._oNomFilterState && this._oNomFilterState.toDate;
    }
    if (!dFrom || !dTo) {
        return;
    }
    // Nominations Details is a SmartTable: remember the dates and reload it
    // (Deal ID / Nomination ID / Commodity / Location / Status filters are added in onSmartTableBeforeRebind)
    this._oNomSmtDates = { from: dFrom, to: dTo };
    this._rebindSmartTable("NomPnl2Smt070");
},

_applyTicketFilters: function (dFrom, dTo) {
    // Fall back to the current Nominations date range when called without dates
    dFrom = dFrom || (this._oNomFilterState && this._oNomFilterState.fromDate);
    dTo   = dTo   || (this._oNomFilterState && this._oNomFilterState.toDate);
    if (!dFrom || !dTo) {
        return;
    }
    // Ticket Details is a SmartTable: remember the dates and reload it
    this._oTicketSmtDates = { from: dFrom, to: dTo };
    this._rebindSmartTable("NomPnl3Smt150");
},


        _formatODataDate: function (oDate) {
            if (!oDate) { return ""; }
            var y = oDate.getFullYear();
            var m = String(oDate.getMonth() + 1).padStart(2, "0");
            var d = String(oDate.getDate()).padStart(2, "0");
            return y + "-" + m + "-" + d;
         },
       
             // ── Selection & Match Creation Logic ────────────────────────────────────
     
             _getSelectedRowData: function (sTableId) {
                 var oTable = this.byId("MainPnlFra013--" + sTableId) || this.byId(sTableId);
                 if (!oTable) { return []; }
                 
                 var aSelectedItems = oTable.getSelectedItems() || [];
                 var oBindingInfo = oTable.getBindingInfo("items");
                 var sModelName = oBindingInfo ? oBindingInfo.model : undefined;

                 return aSelectedItems.reduce(function (acc, oItem) {
                     var oCtx = (sModelName ? oItem.getBindingContext(sModelName) : null) || oItem.getBindingContext();
                     if (!oCtx) { return acc; }
                     var oRow = Object.assign({}, oCtx.getObject()); // Shallow copy to avoid mutating model directly
     
                     if (sTableId === "entTbl") {
                         oRow.Quantity = parseFloat(oRow.PurchaseQuantity) || 0;
                         oRow.DealNumber = oRow.DealNumber || oRow.DocumentNumber;
                         oRow.OriginName = oRow.OriginName || oRow.Origin;
                         oRow.ScheduleDate = oRow.DeliveryDate || oRow.ScheduleDate;
                         oRow.ScheduleMonth = oRow.ScheduleMonth || oRow.ScheduleMonth;
                         oRow.SupplierName = oRow.SupplierID || "";
                         oRow._tableId = sTableId;
                     } else if (sTableId === "oblTbl") {
                         oRow.Quantity = parseFloat(oRow.SalesQuantity) || 0;
                         oRow.DealNumber = oRow.DealNumber || oRow.DocumentNumber;
                         oRow.DestinationName = oRow.DestinationName || oRow.Destination;
                         oRow.ScheduleDate = oRow.DueDate || oRow.ScheduleDate;
                         oRow.ScheduleMonth = oRow.ScheduleMonth || oRow.ScheduleMonth;
                         oRow.Supplier = oRow.Customer;
                         oRow.CustomerName = oRow.CustomerID || "";
                         oRow._tableId = sTableId;
                     } else if (sTableId === "invTbl") {
                         oRow.Quantity = parseFloat(oRow.OnHandInventory || oRow.InventoryQty) || 0;
                         oRow.InventoryQty = oRow.Quantity;
                         oRow.InventoryUOM = oRow.UOM;
                         oRow.DisplayParty = oRow.Plant;
                         oRow.DisplayLocation = oRow.StorageLocation;
                         oRow.Origin = oRow.Plant || "";
                         oRow.OriginName = oRow.StorageLocation || "";
                         oRow.Destination = "";
                         oRow.DestinationName = "";
                         oRow.DealNumber = oRow.Plant ? (oRow.Plant + (oRow.StorageLocation ? "/" + oRow.StorageLocation : "")) : oRow.DocumentNumber;
                         oRow._tableId = sTableId;
                     }
                     acc.push(oRow);
                     return acc;
                 }, []);
             },

             onCreateMatch: function () {
                 var aEntRows = this._getSelectedRowData("entTbl");
                 var aOblRows = this._getSelectedRowData("oblTbl");
                 var aInvRows = this._getSelectedRowData("invTbl");
                 
                 var nTotalSel = aEntRows.length + aOblRows.length + aInvRows.length;
                 if (nTotalSel < 2) {
                     MessageBox.warning("Please select rows from at least 2 tables to create a match.\n You can select from Supply (Entitlements), Demand (Obligations), and/or Inventory.", { 
                         title: "Create Match — Selection Required" 
                     });
                     return;
                 }

                 var aSourceRows, aTargetGroups;
                 if (aEntRows.length > 0) {
                     aSourceRows = aEntRows.map(function (r) { return { row: r, type: "purchase" }; });
                     aTargetGroups = [];
                     if (aOblRows.length) { aOblRows.forEach(function (r) { aTargetGroups.push({ row: r, type: "sales" }); }); }
                     if (aInvRows.length) { aInvRows.forEach(function (r) { aTargetGroups.push({ row: r, type: "inventory" }); }); }
                 } else if (aInvRows.length > 0) {
                     aSourceRows = aInvRows.map(function (r) { return { row: r, type: "inventory" }; });
                     aTargetGroups = aOblRows.map(function (r) { return { row: r, type: "sales" }; });
                 } else {
                     MessageBox.warning("Please select at least one Entitlement or Inventory row as a match source.", { 
                         title: "Create Match — Source Required" 
                     });
                     return;
                 }

                 if (!aTargetGroups || aTargetGroups.length === 0) {
                     MessageBox.warning("Please select at least one Obligation or Inventory row as a match target.", { 
                         title: "Create Match — Target Required" 
                     });
                     return;
                 }

                 // Staging new parent nodes into the matched model
                 var aNewParentNodes = aSourceRows.map(function(oSrc) {
                     var nSrcQty = parseFloat(oSrc.row.Quantity) || 0;
                     return {
                         NodeLabel: "Match: " + oSrc.row.DealNumber,
                         DealNumber: oSrc.row.DealNumber,
                         DocumentNumber: oSrc.row.DocumentNumber || oSrc.row.DealNumber,
                         DocumentItem: oSrc.row.DocumentItem || oSrc.row.PurchaseItem || "",
                         // Show the material code (e.g. 2312), not the commodity text (e.g. JET)
                         Commodity: oSrc.row.Material || oSrc.row.Commodity || "",
                         DisplayQty: nSrcQty,
                         MatchedQtyFormatted: nSrcQty.toLocaleString(),
                         DisplayUOM: oSrc.row.UOM || oSrc.row.PurchaseUOM || "LB",
                         TransactionType: oSrc.row.TransactionType || (oSrc.type === "purchase" ? "P" : ""),
                         Incoterms: oSrc.row.IncoTerms || "",
                         ScheduleType: oSrc.row.ScheduleType || "",
                         RefDocType: oSrc.row.RefDocType || "",
                         ModeOfTransportLabel: oSrc.row.ModeOfTransportText || oSrc.row.ModeOfTransport || "",
                         DisplayDate: oSrc.row.DeliveryDate || oSrc.row.ScheduleDate || "",
                         DisplayMonth: oSrc.row.ScheduleMonth || "",
                         DisplayParty: oSrc.row.SupplierName || oSrc.row.Supplier || "",
                         Origin: oSrc.row.Origin || "",
                         OriginName: oSrc.row.OriginName || "",
                         Destination: oSrc.row.Destination || "",
                         DestinationName: oSrc.row.DestinationName || "",
                         DisplayWeekID: oSrc.row.WeekID || "",
                         MatchSrc: oSrc.type === "purchase" ? "Supply" : "Inventory",
                         Status: "Draft",
                         RowType: "parent",
                         _checked: true,
                         _sourceRaw: oSrc.row,
                         _srcType: oSrc.type,
                         children: aTargetGroups.map(function(oTgt) {
                             var nTgtQty = parseFloat(oTgt.row.Quantity) || 0;
                             var nMatchQty = Math.min(nSrcQty, nTgtQty);

                             var sSrcWeek = oSrc.row.WeekID || "";
                             var sTgtWeek = oTgt.row.WeekID || "";
                             var bWeekConflict = !!(sSrcWeek && sTgtWeek && sSrcWeek !== sTgtWeek);
                             var sSelectedWeekID = sSrcWeek || sTgtWeek || "";

                             var sSrcMoT = oSrc.row.ModeOfTransport || oSrc.row.MOT || "";
                             var sTgtMoT = oTgt.row.ModeOfTransport || oTgt.row.MOT || "";
                             var sSrcMoTText = oSrc.row.ModeOfTransportText || sSrcMoT;
                             var sTgtMoTText = oTgt.row.ModeOfTransportText || sTgtMoT;
                             var bMoTConflict = !!(sSrcMoT && sTgtMoT && sSrcMoT !== sTgtMoT);
                             var sSelectedMoT = sSrcMoT || sTgtMoT || "";

                             var aMoTOptions = [];
                             if (bMoTConflict) {
                                 aMoTOptions = [
                                     { key: sSrcMoT, text: sSrcMoTText || sSrcMoT },
                                     { key: sTgtMoT, text: sTgtMoTText || sTgtMoT }
                                 ];
                             }

                             return {
                                 NodeLabel: "Target: " + oTgt.row.DealNumber,
                                 DealNumber: oTgt.row.DealNumber,
                                 DocumentNumber: oTgt.row.DocumentNumber || oTgt.row.DealNumber,
                                 DocumentItem: oTgt.row.DocumentItem || oTgt.row.SalesItem || "",
                                 Commodity: oTgt.row.Material || oTgt.row.Commodity || "",
                                 MatchedQty: nMatchQty,
                                 MatchedQtyFormatted: nMatchQty.toLocaleString(),
                                 MatchedUOM: oTgt.row.UOM || oTgt.row.SalesUOM || "LB",
                                 TransactionType: oTgt.row.TransactionType || (oTgt.type === "sales" ? "S" : ""),
                                 Incoterms: oTgt.row.IncoTerms || "",
                                 ScheduleType: oTgt.row.ScheduleType || "",
                                 RefDocType: oTgt.row.RefDocType || "",
                                 ModeOfTransportLabel: oTgt.row.ModeOfTransportText || oTgt.row.ModeOfTransport || "",
                                 DisplayDate: oTgt.row.DueDate || oTgt.row.ScheduleDate || "",
                                 DisplayMonth: oTgt.row.ScheduleMonth || "",
                                 DisplayParty: oTgt.row.CustomerName || oTgt.row.Customer || "",
                                 Origin: oTgt.row.Origin || "",
                                 OriginName: oTgt.row.OriginName || "",
                                 Destination: oTgt.row.Destination || "",
                                 DestinationName: oTgt.row.DestinationName || "",
                                 DisplayWeekID: sSelectedWeekID,
                                 MatchSrc: oTgt.type === "sales" ? "Demand" : "Inventory",
                                 Status: "Pending",
                                 RowType: "child",
                                 _checked: true,
                                 _weekConflict: bWeekConflict,
                                 _srcWeekID: sSrcWeek,
                                 _tgtWeekID: sTgtWeek,
                                 _selectedWeekID: sSelectedWeekID,
                                 _motConflict: bMoTConflict,
                                 _srcMoT: sSrcMoT,
                                 _tgtMoT: sTgtMoT,
                                 _selectedMoT: sSelectedMoT,
                                 _motOptions: aMoTOptions,
                                 _targetRaw: oTgt.row,
                                 _tgtType: oTgt.type
                             };
                         })
                     };
                 });

                 var oMM = this.getView().getModel("matchedPositionsModel");
                 if (!oMM) {
                     oMM = new JSONModel({ results: [] });
                     this.getView().setModel(oMM, "matchedPositionsModel");
                 }
                 
                 var aExisting = (oMM.getProperty("/results") || []).concat(aNewParentNodes);
                 oMM.setProperty("/results", aExisting);

                 this._clearAllTableSelections();
                 MessageToast.show(aNewParentNodes.length + " match pair(s) staged successfully.");
             },

             _clearAllTableSelections: function () {
                 var aTableIds = ["entTbl", "oblTbl", "invTbl"];
                 aTableIds.forEach(function (sId) {
                     var oTable = this.byId("MainPnlFra013--" + sId) || this.byId(sId);
                     if (oTable) {
                         if (typeof oTable.removeSelections === "function") {
                             oTable.removeSelections(true);
                         } else if (typeof oTable.clearSelection === "function") {
                             oTable.clearSelection();
                         }
                     }
                 }, this);
             },

             onClearAllSelections: function () {
                 this._clearAllTableSelections();

                 // Also remove the staged matches shown in the Selected Items table
                 var oMM = this.getView().getModel("matchedPositionsModel");
                 if (oMM) {
                     oMM.setProperty("/results", []);
                 }

                 MessageToast.show("Selections cleared.");
             },

             onSelectionChangeENT: function () {
                 // Entitlements table selection changed
             },

             onSelectionChangeOBL: function () {
                 // Obligations table selection changed
             },

             onConfirmMatch: function () {
                 var oMM = this.getView().getModel("matchedPositionsModel");
                 if (!oMM) {
                     MessageBox.warning("No valid match pairs are selected.", {
                         title: "Selection Required"
                     });
                     return;
                 }
                 var aResults = oMM.getProperty("/results") || [];
                 if (aResults.length === 0) {
                     MessageBox.warning("No valid match pairs are selected.", {
                         title: "Selection Required"
                     });
                     return;
                 }

                 var bHasWeekConflict = false;
                 var bHasMoTConflict = false;
                 var aCheckedChildren = [];

                 aResults.forEach(function (oParent) {
                     if (oParent.children && Array.isArray(oParent.children)) {
                         oParent.children.forEach(function (oChild) {
                             if (oChild._checked && oChild.Status !== "Blocked") {
                                 if (oChild._weekConflict && !oChild._selectedWeekID) {
                                     bHasWeekConflict = true;
                                 }
                                 if (oChild._motConflict && !oChild._selectedMoT) {
                                     bHasMoTConflict = true;
                                 }
                                 aCheckedChildren.push({ parent: oParent, child: oChild });
                             }
                         });
                     }
                 });

                 if (bHasWeekConflict) {
                     MessageBox.warning("Please resolve all Week conflicts for checked rows before confirming matches.", {
                         title: "Conflict Resolution Required"
                     });
                     return;
                 }

                 if (bHasMoTConflict) {
                     MessageBox.warning("Please resolve all Mode of Transport conflicts for checked rows before confirming matches.", {
                         title: "Conflict Resolution Required"
                     });
                     return;
                 }

                 if (aCheckedChildren.length === 0) {
                     MessageBox.warning("No valid match pairs are selected.", {
                         title: "Selection Required"
                     });
                     return;
                 }

                 var aPayloads = this._flattenTreeToPayloads(aResults);
                 if (!aPayloads || aPayloads.length === 0) {
                     MessageBox.warning("No valid match pairs are selected.", {
                         title: "Selection Required"
                     });
                     return;
                 }

                 MessageBox.confirm("Send " + aPayloads.length + " checked match pair(s) to the backend?", {
                     title: "Confirm Matches",
                     onClose: function (sAction) {
                         if (sAction === MessageBox.Action.OK || sAction === "OK") {
                             this._saveMatches(aPayloads);
                         }
                     }.bind(this)
                 });
             },

             _flattenTreeToPayloads: function (aResults) {
                 var aPayloads = [];
                 if (!Array.isArray(aResults)) {
                     return aPayloads;
                 }

                 aResults.forEach(function (oParent) {
                     var oSrc = oParent._sourceRaw || {};
                     var sSrcType = oParent._srcType || "purchase";

                     if (oParent.children && Array.isArray(oParent.children)) {
                         oParent.children.forEach(function (oChild) {
                             if (!oChild._checked || oChild.Status === "Blocked") {
                                 return;
                             }

                             var oTgt = oChild._targetRaw || {};
                             var sTgtType = oChild._tgtType || "sales";

                             var oPayload = {
                                 Commodity: oParent.Commodity || oChild.Commodity || oSrc.Material || oTgt.Material || oSrc.Commodity || oTgt.Commodity || "",
                                 Purchasedeal: "",
                                 Purchasedocument: "",
                                 Purchasedocitem: "",
                                 Purchscheddate: null,
                                 Purchschedmonth: "",
                                 Purchquantity: "0",
                                 Purchuom: "",
                                 Supplier: "",
                                 Supplierid: "",
                                 WeekID: oChild._selectedWeekID || oChild.DisplayWeekID || oSrc.WeekID || oTgt.WeekID || "",
                                 Origin: "",
                                 Originname: "",
                                 PTransactionType: "",
                                 PIncoTerms: "",
                                 Plant: "",
                                 Storagelocation: "",
                                 Invquantity: "0",
                                 Invuom: "",
                                 Salesdeal: "",
                                 Salesdocument: "",
                                 Salesdocitem: "",
                                 Salescheddate: null,
                                 Saleschedmonth: "",
                                 Salesquantity: "0",
                                 Salesuom: "",
                                 Customer: "",
                                 Customerid: "",
                                 Destination: "",
                                 DestinationName: "",
                                 STransactionType: "",
                                 SIncoTerms: "",
                                 Matchquantity: String(parseFloat(oChild.MatchedQty) || 0),
                                 Matchuom: oChild.MatchedUOM || oTgt.UOM || oSrc.UOM || "LB",
                                 Matchstatus: "Confirmed",
                                 Matchsource: (sSrcType === "purchase" && sTgtType === "inventory") ? "E2I" : (sSrcType === "inventory" && sTgtType === "sales") ? "I2O" : "E2O",
                                 ModeOfTransport: oChild._selectedMoT || oChild.ModeOfTransport || oSrc.ModeOfTransport || oTgt.ModeOfTransport || ""
                             };

                             // Source mapping
                             if (sSrcType === "purchase") {
                                 oPayload.Purchasedeal = oSrc.DealNumber || oSrc.DocumentNumber || oParent.DealNumber || "";
                                 oPayload.Purchasedocument = oSrc.DocumentNumber || "";
                                 oPayload.Purchasedocitem = oSrc.DocumentItem || oSrc.PurchaseItem || oParent.DocumentItem || "";
                                 oPayload.Purchscheddate = _toODataDate(oSrc.DeliveryDate || oSrc.ScheduleDate || oParent.DisplayDate);
                                 oPayload.Purchschedmonth = _toODataMonth(oSrc.DeliveryDate || oSrc.ScheduleDate || oParent.DisplayDate, oSrc.ScheduleMonth || oParent.DisplayMonth);
                                 oPayload.Purchquantity = String(parseFloat(oSrc.PurchaseQuantity || oSrc.Quantity || oParent.DisplayQty) || 0);
                                 oPayload.Purchuom = oSrc.PurchaseUOM || oSrc.UOM || oParent.DisplayUOM || "";
                                 oPayload.Supplier = oSrc.Supplier || oSrc.SupplierName || oParent.DisplayParty || "";
                                 oPayload.Supplierid = oSrc.SupplierID || oSrc.SupplierId || "";
                                 oPayload.Origin = oSrc.Origin || oParent.Origin || "";
                                 oPayload.Originname = oSrc.OriginName || oParent.OriginName || "";
                                 oPayload.PTransactionType = oSrc.TransactionType || oParent.TransactionType || "P";
                                 oPayload.PIncoTerms = oSrc.IncoTerms || oParent.Incoterms || "";
                             } else if (sSrcType === "inventory") {
                                 oPayload.Plant = oSrc.Plant || "";
                                 oPayload.Storagelocation = oSrc.StorageLocation || "";
                                 oPayload.Invquantity = String(parseFloat(oSrc.OnHandInventory || oSrc.InventoryQty || oSrc.Quantity) || 0);
                                 oPayload.Invuom = oSrc.UOM || oSrc.InventoryUOM || oParent.DisplayUOM || "";
                             }

                             // Target mapping
                             if (sTgtType === "sales") {
                                 oPayload.Salesdeal = oTgt.DealNumber || oTgt.DocumentNumber || oChild.DealNumber || "";
                                 oPayload.Salesdocument = oTgt.DocumentNumber || "";
                                 oPayload.Salesdocitem = oTgt.DocumentItem || oTgt.SalesItem || oChild.DocumentItem || "";
                                 oPayload.Salescheddate = _toODataDate(oTgt.DueDate || oTgt.DeliveryDate || oTgt.ScheduleDate || oChild.DisplayDate);
                                 oPayload.Saleschedmonth = _toODataMonth(oTgt.DueDate || oTgt.DeliveryDate || oTgt.ScheduleDate || oChild.DisplayDate, oTgt.ScheduleMonth || oChild.DisplayMonth);
                                 oPayload.Salesquantity = String(parseFloat(oTgt.SalesQuantity || oTgt.Quantity) || 0);
                                 oPayload.Salesuom = oTgt.SalesUOM || oTgt.UOM || oChild.MatchedUOM || "";
                                 oPayload.Customer = oTgt.Customer || oTgt.CustomerName || oChild.DisplayParty || "";
                                 oPayload.Customerid = oTgt.CustomerID || oTgt.CustomerId || "";
                                 oPayload.Destination = oTgt.Destination || oChild.Destination || "";
                                 oPayload.DestinationName = oTgt.DestinationName || oChild.DestinationName || "";
                                 oPayload.STransactionType = oTgt.TransactionType || oChild.TransactionType || "S";
                                 oPayload.SIncoTerms = oTgt.IncoTerms || oChild.Incoterms || "";
                             } else if (sTgtType === "inventory") {
                                 oPayload.Plant = oTgt.Plant || "";
                                 oPayload.Storagelocation = oTgt.StorageLocation || "";
                                 oPayload.Invquantity = String(parseFloat(oTgt.OnHandInventory || oTgt.InventoryQty || oTgt.Quantity) || 0);
                                 oPayload.Invuom = oTgt.UOM || oTgt.InventoryUOM || oChild.MatchedUOM || "";
                                 oPayload.Matchsource = "Inventory";
                             }

                             aPayloads.push(oPayload);
                         });
                     }
                 });

                 return aPayloads;
             },

             _saveMatches: function (aPayloads) {
                 var oModel = this.getView().getModel();
                 var oView = this.getView();

                 if (!oModel) {
                     MessageBox.error("OData Model is not available.", {
                         title: "Model Error"
                     });
                     return;
                 }

                 oView.setBusy(true);

                if (aPayloads.length === 1) {
    oModel.create("/MatchConfirm", aPayloads[0], {
        success: function (oData) {

            oView.setBusy(false);

            // Store the newly created MatchConfirm record
            this._oLastCreatedMatch = oData;

            MessageBox.success("Match confirmed successfully.", {
                title: "Match Confirmed",
                onClose: function () {
                    this._onMatchSaveSuccess();
                }.bind(this)
            });

        }.bind(this),
                         error: function (oError) {
                             oView.setBusy(false);
                             var sMsg = this._extractODataError(oError);
                             MessageBox.error("Failed to confirm match:\n" + sMsg, {
                                 title: "Save Error"
                             });
                         }.bind(this)
                     });
                 } else {
                     var sGroupId = "matchBatchGroup_" + Date.now();
                     var aCurrentDeferred = oModel.getDeferredGroups() || [];
                     if (aCurrentDeferred.indexOf(sGroupId) === -1) {
                         oModel.setDeferredGroups(aCurrentDeferred.concat([sGroupId]));
                     }

                     aPayloads.forEach(function (oPayload, idx) {
                         var sChangeSetId = "cs_match_" + idx;
                         oModel.create("/MatchConfirm", oPayload, {
                             groupId: sGroupId,
                             changeSetId: sChangeSetId
                         });
                     });

                     oModel.submitChanges({
                         groupId: sGroupId,
                         success: function (oData) {
                             oView.setBusy(false);
                             var aErrors = this._parseBatchErrors(oData);
                             if (aErrors.length === 0) {
                                 MessageBox.success(aPayloads.length + " match(es) confirmed successfully.", {
                                     title: "Match Confirmed",
                                     onClose: function () {
                                         this._onMatchSaveSuccess();
                                     }.bind(this)
                                 });
                             } else {
                                 oModel.resetChanges();
                                 var sErrorSummary = aErrors.join("\n• ");
                                 if (aErrors.length < aPayloads.length) {
                                     MessageBox.warning("Some matches were saved, but " + aErrors.length + " error(s) occurred:\n• " + sErrorSummary, {
                                         title: "Partial Success"
                                     });
                                     this._onMatchSaveSuccess();
                                 } else {
                                     MessageBox.error("Failed to confirm matches:\n• " + sErrorSummary, {
                                         title: "Batch Save Error"
                                     });
                                 }
                             }
                         }.bind(this),
                         error: function (oError) {
                             oView.setBusy(false);
                             oModel.resetChanges();
                             var sMsg = this._extractODataError(oError);
                             MessageBox.error("Batch request failed:\n" + sMsg, {
                                 title: "Error"
                             });
                         }.bind(this)
                     });
                 }
             },

             _parseBatchErrors: function (oData) {
                 var aErrors = [];
                 if (!oData || !oData.__batchResponses) {
                     return aErrors;
                 }

                 oData.__batchResponses.forEach(function (oResp) {
                     if (oResp.response && oResp.response.statusCode && parseInt(oResp.response.statusCode, 10) >= 400) {
                         aErrors.push(this._extractODataError(oResp.response));
                     } else if (oResp.statusCode && parseInt(oResp.statusCode, 10) >= 400) {
                         aErrors.push(this._extractODataError(oResp));
                     } else if (oResp.__changeResponses && Array.isArray(oResp.__changeResponses)) {
                         oResp.__changeResponses.forEach(function (oChange) {
                             if (oChange.statusCode && parseInt(oChange.statusCode, 10) >= 400) {
                                 aErrors.push(this._extractODataError(oChange));
                             } else if (oChange.response && oChange.response.statusCode && parseInt(oChange.response.statusCode, 10) >= 400) {
                                 aErrors.push(this._extractODataError(oChange.response));
                             }
                         }, this);
                     }
                 }, this);

                 return aErrors;
             },

             _onMatchSaveSuccess: function () {
                 var oMM = this.getView().getModel("matchedPositionsModel");
                 if (oMM) {
                     oMM.setProperty("/results", []);
                 }

                 if (this._oPosFilterState && this._oPosFilterState.fromDate && this._oPosFilterState.toDate) {
                     this._applyPositionFilters(this._oPosFilterState.fromDate, this._oPosFilterState.toDate);
                 }

                 var oInvTable = this.byId("MainPnlFra013--" + "invTbl") || this.byId("invTbl");
                 if (oInvTable) {
                     try {
                         var oBinding = oInvTable.getBinding("items");
                         if (oBinding && typeof oBinding.refresh === "function") {
                             oBinding.refresh(true);
                         }
                     } catch (e) {
                         Log.warning("Could not refresh invTbl binding:", e);
                     }
                 }
             },

             onMatchCheckChange: function (oEvent) {
                 var oSource = oEvent.getSource();
                 var oCtx = oSource.getBindingContext("matchedPositionsModel");
                 if (!oCtx) { return; }
                 var oObj = oCtx.getObject();
                 var bSelected = oEvent.getParameter("selected");
                 if (oObj.RowType === "parent" && oObj.children) {
                     oObj.children.forEach(function (oChild) {
                         oChild._checked = bSelected;
                     });
                 }
                 var oMM = this.getView().getModel("matchedPositionsModel");
                 if (oMM) { oMM.refresh(true); }
             },

             onMoTSelectionChange: function (oEvent) {
                 var oSource = oEvent.getSource();
                 var oCtx = oSource.getBindingContext("matchedPositionsModel");
                 if (!oCtx) { return; }
                 var oChild = oCtx.getObject();
                 var oSelectedItem = oEvent.getParameter("selectedItem");
                 oChild._selectedMoT = oSelectedItem ? oSelectedItem.getKey() : oSource.getSelectedKey();
                 var oMM = this.getView().getModel("matchedPositionsModel");
                 if (oMM) { oMM.refresh(true); }
             },

             onWeekIDSelectionChange: function (oEvent) {
                 var oSource = oEvent.getSource();
                 var oCtx = oSource.getBindingContext("matchedPositionsModel");
                 if (!oCtx) { return; }
                 var oChild = oCtx.getObject();
                 var oSelectedItem = oEvent.getParameter("selectedItem");
                 oChild._selectedWeekID = oSelectedItem ? oSelectedItem.getKey() : oSource.getSelectedKey();
                 var oMM = this.getView().getModel("matchedPositionsModel");
                 if (oMM) { oMM.refresh(true); }
             },

             onMatchedQtyChange: function (oEvent) {
                 var oSource = oEvent.getSource();
                 var oCtx = oSource.getBindingContext("matchedPositionsModel");
                 if (!oCtx) { return; }
                 var oObj = oCtx.getObject();
                 var nVal = parseFloat(oSource.getValue()) || 0;
                 oObj.MatchedQty = nVal;
                 oObj.MatchedQtyFormatted = nVal.toLocaleString();
                 var oMM = this.getView().getModel("matchedPositionsModel");
                 if (oMM) { oMM.refresh(true); }
             },

             onDeleteMatchedRow: function (oEvent) {
                 var oSource = oEvent.getSource();
                 var oCtx = oSource.getBindingContext("matchedPositionsModel");
                 if (!oCtx) { return; }
                 var sPath = oCtx.getPath();
                 var oMM = this.getView().getModel("matchedPositionsModel");
                 if (!oMM) { return; }
                 var aResults = oMM.getProperty("/results") || [];
                 var aParts = sPath.split("/");
                 if (aParts.length === 3 && aParts[1] === "results") {
                     var iIdx = parseInt(aParts[2], 10);
                     aResults.splice(iIdx, 1);
                 } else if (aParts.length === 5 && aParts[1] === "results" && aParts[3] === "children") {
                     var iParentIdx = parseInt(aParts[2], 10);
                     var iChildIdx = parseInt(aParts[4], 10);
                     if (aResults[iParentIdx] && aResults[iParentIdx].children) {
                         aResults[iParentIdx].children.splice(iChildIdx, 1);
                         if (aResults[iParentIdx].children.length === 0) {
aResults.splice(iParentIdx, 1);
                         }
                     }
                 }
                 oMM.setProperty("/results", aResults);
                 oMM.refresh(true);
                 MessageToast.show("Matched row removed.");
             },


 onDeleteSelectedMatches: function () {

    var that = this;

    // =====================================================
    // 1. Get Matched Positions table
    // =====================================================

    var oTable = this.byId("MainPnlFra013--matchTbl") ||
                 this.byId("matchTbl");

    if (!oTable) {
        MessageBox.error("Matched Positions table not found.");
        return;
    }


    // =====================================================
    // 2. Get selected row(s)
    // =====================================================

    var aSelectedItems = [];

    if (typeof oTable.getSelectedItems === "function") {
        aSelectedItems = oTable.getSelectedItems();
    }


    // =====================================================
    // 3. Validate selection
    // =====================================================

    if (!aSelectedItems || aSelectedItems.length === 0) {

        MessageBox.warning(
            "Please select a record to delete.",
            {
                title: "Delete Selected"
            }
        );

        return;
    }


    // =====================================================
    // 4. Get OData model
    // =====================================================

    var oODataModel =
        (this.getOwnerComponent() &&
         this.getOwnerComponent().getModel()) ||
        this.getView().getModel();


    if (!oODataModel) {

        MessageBox.error(
            "OData model not found."
        );

        return;
    }


    // =====================================================
    // 5. Get selected MatchConfirm records
    // =====================================================

    var aSelectedRecords = [];

    aSelectedItems.forEach(function (oItem) {

        var oContext =
            (oItem.getBindingContext("MatchPosData") || oItem.getBindingContext());

        if (!oContext) {
            return;
        }

        var oObject = oContext.getObject();

        if (oObject && oObject.Matchid) {
            aSelectedRecords.push(oObject);
        }
    });


    // =====================================================
    // 6. Validate Matchid
    // =====================================================

    if (aSelectedRecords.length === 0) {

        MessageBox.error(
            "Selected record does not contain Matchid."
        );

        return;
    }


    // =====================================================
    // 7. Confirmation popup
    // =====================================================

    MessageBox.confirm(
        "Are you sure you want to delete " +
        aSelectedRecords.length +
        " selected record(s)?",
        {
            title: "Confirm Delete",

            actions: [
                MessageBox.Action.YES,
                MessageBox.Action.NO
            ],

            emphasizedAction: MessageBox.Action.YES,

            onClose: function (sAction) {

                if (sAction !== MessageBox.Action.YES) {
                    return;
                }

                that._deleteSelectedMatchRecords(
                    oODataModel,
                    oTable,
                    aSelectedRecords
                );
            }
        }
    );
},


onCancelNominations: function () {
    var that = this;
    var oTable = this.byId("MainPnlFra015--NomPnl2Tbl062");
    var oOData = this.getView().getModel();

    var mKeys = {};
    oTable.getSelectedItems().forEach(function (oItem) {
        var oRow = (oItem.getBindingContext("NomDetailsData") || oItem.getBindingContext()).getObject();
        if (oRow && oRow.NominationKey) {
            mKeys[oRow.NominationKey] = true;
        }
    });
    var aNomNos = Object.keys(mKeys);

    if (!aNomNos.length) {
        MessageToast.show("Select at least one nomination.");
        return;
    }

    MessageBox.confirm("Cancel " + aNomNos.length + " nomination(s)?", {
        title: "Confirm Cancel",
        actions: [MessageBox.Action.YES, MessageBox.Action.NO],
        emphasizedAction: MessageBox.Action.YES,
        onClose: function (sAction) {
            if (sAction !== MessageBox.Action.YES) { return; }

            var iDone = 0;
            var aErrors = [];
            oTable.setBusy(true);

            aNomNos.forEach(function (sNomNo) {
                var sPath = "/" + oOData.createKey("NomCreate", { nomno: sNomNo });
                oOData.remove(sPath, {
                    eTag: "*",
                    success: finish,
                    error: function (oError) {
                        aErrors.push(sNomNo + ": " + that._extractODataError(oError));
                        finish();
                    }
                });
            });

            function finish() {
                if (++iDone < aNomNos.length) { return; }
                oTable.setBusy(false);
                oTable.removeSelections(true);
                if (aErrors.length) {
                    MessageBox.error(aErrors.join("\n"));
                } else {
                    MessageToast.show("Nomination(s) cancelled.");
                }
                that.onNominationRefresh();
            }
        }
    });
},

_deleteSelectedMatchRecords: function (
    oODataModel,
    oTable,
    aSelectedRecords
) {

    var that = this;

    var iTotal = aSelectedRecords.length;
    var iCompleted = 0;
    var iSuccess = 0;
    var aErrors = [];


    oTable.setBusy(true);


    aSelectedRecords.forEach(function (oRecord) {

        var sMatchId = oRecord.Matchid;

        // =================================================
        // Build OData key
        // =================================================

        var sPath = oODataModel.createKey(
            "MatchConfirm",
            {
                Matchid: sMatchId
            }
        );


        // =================================================
        // Get ETag
        // =================================================

        var sETag = null;

        if (oRecord.__metadata &&
            oRecord.__metadata.etag) {

            sETag = oRecord.__metadata.etag;
        }


        // =================================================
        // DELETE MatchConfirm record
        // =================================================

        oODataModel.remove(
            "/" + sPath,
            {

                eTag: sETag || "*",

                success: function () {

                    iSuccess++;
                    iCompleted++;

                    checkFinished();
                },

                error: function (oError) {

                    iCompleted++;

                    var sError =
                        that._extractODataError(oError);

                    aErrors.push(
                        sMatchId + ": " + sError
                    );

                    checkFinished();
                }
            }
        );
    });


    // =====================================================
    // Check whether all DELETE calls completed
    // =====================================================

    function checkFinished() {

        if (iCompleted !== iTotal) {
            return;
        }


        oTable.setBusy(false);


        // =================================================
        // Clear selected rows
        // =================================================

        if (typeof oTable.removeSelections === "function") {
            oTable.removeSelections(true);
        }


      // =================================================
// Refresh Matched Positions automatically
// =================================================

var oMatchModel = that.getView().getModel("MatchPosData");

if (oMatchModel) {
    // Clear old data first
    oMatchModel.setProperty("/MatchPosSet", []);
}

// Get CURRENT filter values
var dFrom = that._oPosFilterState.fromDate;
var dTo   = that._oPosFilterState.toDate;

// Reload Matched Positions using current filters
if (dFrom && dTo) {

    that._applyPositionFilters(
        dFrom,
        dTo
    );

} else {

    // Fallback: use the existing refresh function
    that.onMatchPosRefresh();
}

        // =================================================
        // Show result
        // =================================================

        if (aErrors.length === 0) {

            MessageBox.success(
                iSuccess +
                " record(s) deleted successfully.",
                {
                    title: "Delete Successful"
                }
            );

        } else if (iSuccess > 0) {

            MessageBox.warning(
                iSuccess +
                " record(s) deleted successfully.\n\n" +
                aErrors.length +
                " record(s) failed:\n\n" +
                aErrors.join("\n"),
                {
                    title: "Partial Delete"
                }
            );

        } else {

            MessageBox.error(
                "Failed to delete the selected record(s).\n\n" +
                aErrors.join("\n"),
                {
                    title: "Delete Failed"
                }
            );
        }
    }
},




        // ══════════════════════════════════════════════════════════════════════
        //  CREATE NOMINATIONS DIALOG SUBSYSTEM (from Matched Positions)
        // ══════════════════════════════════════════════════════════════════════

        // ==================== F4 VALUE HELP — CARRIER (TSW001) ====================
        onCarrierValueHelp: function (oEvent) {
            var oInput = oEvent.getSource();
            this._oActiveCarrierInput = oInput;
            var oCtx = oInput.getBindingContext("nomDialogModel");
            this._oActiveCarrierCtxPath = oCtx ? oCtx.getPath() : null;

            var that = this;
            var oODataModel = (this.getOwnerComponent() && this.getOwnerComponent().getModel()) || this.getView().getModel();
            oODataModel.read("/PartnerInfo(p_role='',p_roletype='TSW001')/Set", {
                success: function (oData) {
                    var aResults = oData.results || [];
                    that.getView().getModel("CarrierVHDModel").setProperty("/results", aResults);

                    if (!that._oCarrierVHD) {
                        that._oCarrierVHD = new SelectDialog({
                            title: "Select Carrier",
                            noDataText: "No carriers found",
                            search: that._onCarrierVHDSearch.bind(that),
                            confirm: that._onCarrierVHDConfirm.bind(that),
                            cancel: function () { }
                        });
                        that.getView().addDependent(that._oCarrierVHD);
                    }
                    that._oCarrierVHD.bindAggregation("items", {
                        path: "CarrierVHDModel>/results",
                        template: new StandardListItem({
                            title: "{CarrierVHDModel>PartnerName}",
                            description: "{CarrierVHDModel>Supplier}"
                        }),
                        templateShareable: true
                    });
                    that._oCarrierVHD.open();
                },
                error: function () {
                    MessageToast.show("Failed to load carrier data.");
                }
            });
        },

        _onCarrierVHDSearch: function (oEvent) {
            var sVal = oEvent.getParameter("value") || "";
            oEvent.getParameter("itemsBinding").filter(
                sVal ? [new Filter({
                    filters: [
                        new Filter("PartnerName", FilterOperator.Contains, sVal),
                        new Filter("Supplier", FilterOperator.Contains, sVal)
                    ], and: false
                })] : []
            );
        },

        _onCarrierVHDConfirm: function (oEvent) {
            var oItem = oEvent.getParameter("selectedItem");
            if (!oItem) { return; }
            var sName = oItem.getTitle();        // PartnerName
            var sCode = oItem.getDescription();  // Supplier (ID) — the highlighted value

            var oModel = this.getView().getModel("nomDialogModel");
            var sPath = this._oActiveCarrierCtxPath;

            if (sPath) {
                oModel.setProperty(sPath + "/CarrierName", sName);
                oModel.setProperty(sPath + "/CarrierCode", sCode);
                // Display ONLY the code in the input so only the ID is ever shown/passed
                if (this._oActiveCarrierInput) { this._oActiveCarrierInput.setValue(sCode); }
            }
            MessageToast.show("Carrier selected: " + sCode + (sName ? " (" + sName + ")" : ""));
        },

        // ==================== F4 VALUE HELP — Supplier (TSW002) ====================
        onShipperValueHelp: function (oEvent) {
            var oInput = oEvent.getSource();
            this._oActiveShipperInput = oInput;
            var oCtx = oInput.getBindingContext("nomDialogModel");
            this._oActiveShipperCtxPath = oCtx ? oCtx.getPath() : null;

            var that = this;
            var oODataModel = (this.getOwnerComponent() && this.getOwnerComponent().getModel()) || this.getView().getModel();
            oODataModel.read("/PartnerInfo(p_role='0001014749',p_roletype='TSW003')/Set", {
                success: function (oData) {
                    var aResults = oData.results || [];
                    that.getView().getModel("ShipperVHDModel").setProperty("/results", aResults);

                    if (!that._oShipperVHD) {
                        that._oShipperVHD = new SelectDialog({
                            title: "Select Shipper",
                            noDataText: "No Shippers found",
                            search: that._onShipperVHDSearch.bind(that),
                            confirm: that._onShipperVHDConfirm.bind(that),
                            cancel: function () { }
                        });
                        that.getView().addDependent(that._oShipperVHD);
                    }
                    that._oShipperVHD.bindAggregation("items", {
                        path: "ShipperVHDModel>/results",
                        template: new StandardListItem({
                            title: "{ShipperVHDModel>PartnerName}",
                            description: "{ShipperVHDModel>Supplier}"
                        }),
                        templateShareable: true
                    });
                    that._oShipperVHD.open();
                },
                error: function () {
                    MessageToast.show("Failed to load Shipper data.");
                }
            });
        },

        _onShipperVHDSearch: function (oEvent) {
            var sVal = oEvent.getParameter("value") || "";
            oEvent.getParameter("itemsBinding").filter(
                sVal ? [new Filter({
                    filters: [
                        new Filter("PartnerName", FilterOperator.Contains, sVal),
                        new Filter("Supplier", FilterOperator.Contains, sVal)
                    ], and: false
                })] : []
            );
        },

        _onShipperVHDConfirm: function (oEvent) {
            var oItem = oEvent.getParameter("selectedItem");
            if (!oItem) { return; }
            var sName = oItem.getTitle();        // PartnerName
            var sCode = oItem.getDescription();  // Supplier (ID) — the highlighted value

            var oModel = this.getView().getModel("nomDialogModel");
            var sPath = this._oActiveShipperCtxPath;

            if (sPath) {
                oModel.setProperty(sPath + "/ShipperName", sName);
                oModel.setProperty(sPath + "/ShipperCode", sCode);
                // Display ONLY the code in the input so only the ID is ever shown/passed
                if (this._oActiveShipperInput) { this._oActiveShipperInput.setValue(sCode); }
            }
            MessageToast.show("Shipper selected: " + sCode + (sName ? " (" + sName + ")" : ""));
        },

        // ==================== F4 VALUE HELP — VEHICLE ====================
        onVehicleValueHelp: function (oEvent) {
            var oInput = oEvent.getSource();
            this._oActiveVehicleInput = oInput;
            var oCtx = oInput.getBindingContext("nomDialogModel");
            this._oActiveVehicleCtxPath = oCtx ? oCtx.getPath() : null;

            var that = this;
            var oODataModel = (this.getOwnerComponent() && this.getOwnerComponent().getModel()) || this.getView().getModel();
            oODataModel.read("/VehicleInfo", {
                success: function (oData) {
                    var aResults = oData.results || [];
                    that.getView().getModel("VehicleVHDModel").setProperty("/results", aResults);

                    if (!that._oVehicleVHD) {
                        that._oVehicleVHD = new SelectDialog({
                            title: "Select Vehicle",
                            noDataText: "No vehicles found",
                            search: that._onVehicleVHDSearch.bind(that),
                            confirm: that._onVehicleVHDConfirm.bind(that),
                            cancel: function () { }
                        });
                        that.getView().addDependent(that._oVehicleVHD);
                    }
                    that._oVehicleVHD.bindAggregation("items", {
                        path: "VehicleVHDModel>/results",
                        template: new StandardListItem({
                            title: "{VehicleVHDModel>VehicleDesc}",
                            description: "{VehicleVHDModel>VehicleID}"
                        }),
                        templateShareable: true
                    });
                    that._oVehicleVHD.open();
                },
                error: function () {
                    MessageToast.show("Failed to load vehicle data.");
                }
            });
        },

        _onVehicleVHDSearch: function (oEvent) {
            var sVal = oEvent.getParameter("value") || "";
            oEvent.getParameter("itemsBinding").filter(
                sVal ? [new Filter({
                    filters: [
                        new Filter("VehicleDesc", FilterOperator.Contains, sVal),
                        new Filter("VehicleID", FilterOperator.Contains, sVal)
                    ], and: false
                })] : []
            );
        },

        _onVehicleVHDConfirm: function (oEvent) {
            var oItem = oEvent.getParameter("selectedItem");
            if (!oItem) { return; }
            var sDesc = oItem.getTitle();        // VehicleDesc
            var sId = oItem.getDescription();    // VehicleID — the highlighted value

            var oModel = this.getView().getModel("nomDialogModel");
            var sPath = this._oActiveVehicleCtxPath;

            if (sPath) {
                oModel.setProperty(sPath + "/VehicleId", sId);
                oModel.setProperty(sPath + "/VehicleDesc", sDesc);
                // Display ONLY the ID in the input so only the ID is ever shown/passed
                if (this._oActiveVehicleInput) { this._oActiveVehicleInput.setValue(sId); }
            }
            MessageToast.show("Vehicle selected: " + sId + (sDesc ? " \u2014 " + sDesc : ""));
        },

        // ==================== CORE NOMINATION DIALOG OPEN & BUILD ====================
        onCreateNominationsFromMatches: function (oEvent) {
            var oTable = this.byId("MainPnlFra013--matchTbl") || this.byId("matchTbl");
            if (!oTable && oEvent && typeof oEvent.getSource === "function") {
                var oBtn = oEvent.getSource();
                var sPrefix = oBtn.getId().split("--")[0] + "--";
                oTable = this.byId(sPrefix + "matchTbl") || Element.getElementById(sPrefix + "matchTbl");
            }
            if (!oTable) {
                var aControls = this.getView().findAggregatedObjects(true, function (oControl) {
                    return oControl.getId && (oControl.getId().indexOf("matchTbl") !== -1);
                });
                if (aControls && aControls.length > 0) {
                    oTable = aControls[0];
                }
            }

            if (!oTable) {
                MessageBox.error("Could not find the Matched Positions table.", { title: "Error" });
                return;
            }

            var oData = null;
            if (typeof oTable.getSelectedItems === "function") {
                var aSelectedItems = oTable.getSelectedItems();
                if (!aSelectedItems || !aSelectedItems.length) {
                    MessageBox.warning(
                        "Please select exactly one confirmed matched position to create nominations from.",
                        { title: "Create Nominations" }
                    );
                    return;
                }
                if (aSelectedItems.length > 1) {
                    MessageBox.warning(
                        "Only one matched position can be selected at a time to create nominations.\n\nPlease select a single row and try again.",
                        { title: "Create Nominations \u2014 Single Selection Required" }
                    );
                    return;
                }
                var oCtx = aSelectedItems[0].getBindingContext("MatchPosData") || aSelectedItems[0].getBindingContext();
                oData = oCtx ? oCtx.getObject() : null;
            } else if (typeof oTable.getSelectedIndices === "function") {
                var aIndices = oTable.getSelectedIndices();
                if (!aIndices.length) {
                    MessageBox.warning(
                        "Please select exactly one confirmed matched position to create nominations from.",
                        { title: "Create Nominations" }
                    );
                    return;
                }
                if (aIndices.length > 1) {
                    MessageBox.warning(
                        "Only one matched position can be selected at a time to create nominations.\n\nPlease select a single row and try again.",
                        { title: "Create Nominations \u2014 Single Selection Required" }
                    );
                    return;
                }
                var oCtx2 = oTable.getContextByIndex(aIndices[0]);
                oData = oCtx2 ? oCtx2.getObject() : null;
            }

            if (!oData) {
                MessageToast.show("Could not retrieve data for the selected row.");
                return;
            }

            this._openCreateNominationsDialog(oData);
        },

        _getDistinctMOTsFromMatch: function (oMatchRow) {
            // Seed _motDescMap from every description field the backend may return
            var _seedDesc = function (sCode, sDesc) {
                if (sCode && sDesc && !_motDescMap[sCode]) { _motDescMap[sCode] = sDesc; }
            };
            _seedDesc(oMatchRow.ModeOfTransport, oMatchRow.ModeOfTransportDesc || oMatchRow.ModeOfTransportText || "");
            _seedDesc(oMatchRow.PModeOfTransport, oMatchRow.PModeOfTransportDesc || oMatchRow.PModeOfTransportText || "");
            _seedDesc(oMatchRow.SModeOfTransport, oMatchRow.SModeOfTransportDesc || oMatchRow.SModeOfTransportText || "");

            var aMOTs = [];
            var _addMoT = function (sCode) {
                if (sCode && aMOTs.indexOf(sCode) === -1) { aMOTs.push(sCode); }
            };
            _addMoT(oMatchRow.ModeOfTransport);
            _addMoT(oMatchRow.PModeOfTransport);
            _addMoT(oMatchRow.SModeOfTransport);
            if (oMatchRow.Purchase && oMatchRow.Purchase.ModeOfTransport) {
                _seedDesc(oMatchRow.Purchase.ModeOfTransport, oMatchRow.Purchase.ModeOfTransportDesc || "");
                _addMoT(oMatchRow.Purchase.ModeOfTransport);
            }
            if (oMatchRow.Sales && oMatchRow.Sales.ModeOfTransport) {
                _seedDesc(oMatchRow.Sales.ModeOfTransport, oMatchRow.Sales.ModeOfTransportDesc || "");
                _addMoT(oMatchRow.Sales.ModeOfTransport);
            }
            if (aMOTs.length === 0) { aMOTs.push(""); }

            return aMOTs.map(function (sCode) {
                return { key: sCode, text: _motDisplay(sCode) || sCode };
            });
        },

        _openCreateNominationsDialog: function (oMatchData) {
            var oView = this.getView();
            var that = this;

            this._buildNomDialogModel(oMatchData);

            var aMOToptions = this._getDistinctMOTsFromMatch(oMatchData);
            var oNomMOTModel = this.getView().getModel("nomMOTModel");
            if (!oNomMOTModel) {
                oNomMOTModel = new JSONModel({ options: [] });
                this.getView().setModel(oNomMOTModel, "nomMOTModel");
            }
            oNomMOTModel.setProperty("/options", aMOToptions);

            if (!this._pNomDialog) {
                this._pNomDialog = Fragment.load({
                    id: oView.getId(),
                    name: "genslogiques.logisticsdashboard.fragments.CreateNominationsDialog",
                    controller: this
                }).then(function (oDialog) {
                    oView.addDependent(oDialog);
                    that._oNomDialog = oDialog;
                    return oDialog;
                }).catch(function (oErr) {
                    Log.error("Error loading CreateNominationsDialog fragment:", oErr);
                    MessageBox.error("Failed to load Nomination dialog: " + (oErr && oErr.message ? oErr.message : oErr));
                    that._pNomDialog = null;
                });
            }

            this._pNomDialog.then(function (oDialog) {
                if (oDialog) {
                    oDialog.open();
                }
            });
        },

        // Helper — Monday of ISO WeekID (YYYYWW)
        _getMondayFromWeekID: function (sWeekID) {
            if (!sWeekID || String(sWeekID).length < 6) { return null; }
            var sW = String(sWeekID).trim();
            var nYear = parseInt(sW.substring(0, 4), 10);
            var nWeek = parseInt(sW.substring(4), 10);
            if (isNaN(nYear) || isNaN(nWeek) || nWeek < 1 || nWeek > 53) { return null; }
            // ISO 8601: 4 January is always in week 1
            var oJan4 = new Date(Date.UTC(nYear, 0, 4));
            var nDow = oJan4.getUTCDay() || 7;           // Mon=1 … Sun=7
            var oMonday = new Date(oJan4);
            oMonday.setUTCDate(oJan4.getUTCDate() - (nDow - 1) + (nWeek - 1) * 7);
            oMonday.setUTCHours(0, 0, 0, 0);
            return oMonday;
        },

        _buildNomDialogModel: function (oRow) {
            var sPurchDateVal = oRow.Purchscheddate || oRow.PurchSchedDate || oRow.DeliveryDate || oRow.ScheduleDate || "";
            var sSalesDateVal = oRow.Salescheddate || oRow.SalesSchedDate || oRow.DueDate || oRow.ScheduleDate || "";

            var oPurchDate = _parseDate(sPurchDateVal) || new Date();
            var nMatchQty = parseFloat(oRow.Matchquantity || oRow.MatchQuantity) || 0;
            var nPurchQty = parseFloat(oRow.Purchquantity || oRow.PurchaseQuantity) || 0;
            var sUOM = oRow.Matchuom || oRow.MatchUOM || oRow.Purchuom || oRow.UOM || "";
            var nDefaultRows = 1;

            var sCommodity = (oRow.Commodity || "").trim();
            var sWeekID = (oRow.WeekID || oRow.Purchschedmonth || "").trim();
            var sPurchDealNumber = (oRow.Purchasedeal || oRow.PurchDealNumber || "").trim();
            var sSalesDealNumber = (oRow.Salesdeal || oRow.SalesDealNumber || "").trim();
            var sMatchQtyLabel = _fmtQty(nMatchQty, sUOM);

            var sMatchSource = (oRow.Matchsource || oRow.MatchSource || oRow.Matchsrc || "").trim();
            var sPlantVal = (oRow.Plant || "").trim();
            var sStorageLocVal = (oRow.Storagelocation || oRow.StorageLocation || "").trim();

            var sMoT = oRow.ModeOfTransport || "";
            var sMoTDesc = oRow.ModeOfTransportDesc || oRow.ModeOfTransportText || oRow.MOTDescription || "";
            if (sMoT && sMoTDesc) { _motDescMap[sMoT] = sMoTDesc; }

            var oWeekMonday = this._getMondayFromWeekID(sWeekID);
            var oStartDate = oWeekMonday || oPurchDate;
            var sMoTLabel = _motDisplay(sMoT) || sMoT;

            var sDialogTitle = "Create Nomination" +
                (sCommodity ? " \u2014 " + sCommodity : "") +
                (sWeekID ? " \u2014 " + sWeekID : "") +
                (sMatchQtyLabel ? " \u2014 " + sMatchQtyLabel : "");

            var sPurchDoc = oRow.Purchasedocument || oRow.PurchaseDocument || "";
            var sPurchItem = oRow.Purchasedocitem || oRow.PurchaseDocItem || "";
            var sSalesDoc = oRow.Salesdocument || oRow.SalesDocument || "";
            var sSalesItem = oRow.Salesdocitem || oRow.SalesDocItem || "";

            var sOrigin = oRow.Origin || "";
            var sOriginName = oRow.OriginName || oRow.Originname || oRow.Origin || "";
            var sOriginDisplay = (sOrigin && sOriginName && sOrigin !== sOriginName)
                ? sOrigin + " \u2014 " + sOriginName
                : (sOrigin || sOriginName);

            var sDest = oRow.Destination || "";
            var sDestName = oRow.DestinationName || oRow.Destination || "";
            var sDestDisplay = (sDest && sDestName && sDest !== sDestName)
                ? sDest + " \u2014 " + sDestName
                : (sDest || sDestName);

            var sSupplierID = oRow.Supplierid || oRow.SupplierId || oRow.SupplierID || oRow.SUPPLIERID || "";
            var sSupplierName = oRow.Supplier || oRow.SupplierName || sSupplierID;
            if (sSupplierName && !sSupplierID && /^\d+$/.test(sSupplierName)) {
                sSupplierID = sSupplierName; sSupplierName = "";
            }
            var sSupplierDisplay = (sSupplierID && sSupplierName && sSupplierID !== sSupplierName)
                ? sSupplierID + " \u2014 " + sSupplierName
                : (sSupplierID || sSupplierName);

            var sCustomerID = oRow.Customerid || oRow.CustomerId || oRow.CustomerID || oRow.CUSTOMERID || "";
            var sCustomerName = oRow.Customer || oRow.CustomerName || sCustomerID;
            if (sCustomerName && !sCustomerID && /^\d+$/.test(sCustomerName)) {
                sCustomerID = sCustomerName; sCustomerName = "";
            }
            var sCustomerDisplay = (sCustomerID && sCustomerName && sCustomerID !== sCustomerName)
                ? sCustomerID + " \u2014 " + sCustomerName
                : (sCustomerID || sCustomerName);

            var sPTxType = oRow.PTransactionType || "";
            var sSTxType = oRow.STransactionType || "";
            var sPInco = oRow.PIncoTerms || "";
            var sSInco = oRow.SIncoTerms || "";

            var sPurchUOM = oRow.Purchuom || oRow.UOM || sUOM;
            var sSalesUOM = oRow.Salesuom || oRow.UOM || sUOM;
            var nSalesQty = parseFloat(oRow.Salesquantity || oRow.SalesQuantity) || 0;

            var bIsE2I = (sMatchSource === "E2I");
            var bIsI2O = (sMatchSource === "I2O");

            var bIsE2I_DAP = (sMatchSource === "E2I" && sPInco === "DAP");
            var bIsI2O_FOB = (sMatchSource === "I2O" && sSInco === "FOB");

            var bShowOriginPanel = true;
            var bShowDestinationPanel = true;

            var sLocationLeftLabel = "";
            var sLocationLeftValue = "";
            var sLocationRightLabel = "";
            var sLocationRightValue = "";

            var sOriginDealNumber = sPurchDealNumber;
            var sOriginLocation = sOriginDisplay;
            var sOriginQty = _fmtQty(nPurchQty, sPurchUOM);
            var sOriginPartner = sSupplierDisplay;
            var sOriginDateDisplay = _fmtDate(sPurchDateVal);

            var sDestinationDealNumber = sSalesDealNumber;
            var sDestinationLocation = sDestDisplay;
            var sDestinationQty = _fmtQty(nSalesQty, sSalesUOM);
            var sDestinationPartner = sCustomerDisplay;

            if (bIsE2I_DAP) {
                // Destination should show Entitlement data
                sDestinationDealNumber = sPurchDealNumber;
                sDestinationLocation = sOriginDisplay;
                sDestinationQty = _fmtQty(nPurchQty, sPurchUOM);
                sDestinationPartner = sSupplierDisplay;
                sLocationRightLabel = "Entitlement Location";
                sLocationRightValue = sOriginDisplay || sOrigin || "";
                bShowOriginPanel = false;
                bShowDestinationPanel = true;
            } else if (bIsI2O_FOB) {
                // Origin should show Obligation data
                sOriginDealNumber = sSalesDealNumber;
                sOriginLocation = sDestDisplay;
                sOriginQty = _fmtQty(nSalesQty, sSalesUOM);
                sOriginPartner = sCustomerDisplay;
                sLocationLeftLabel = "Obligation Location";
                sLocationLeftValue = sDestDisplay || sDest || "";
                bShowOriginPanel = true;
                bShowDestinationPanel = false;
            } else if (bIsE2I) {
                sLocationLeftLabel = "Entitlement Location";
                sLocationLeftValue = sOriginDisplay || sOrigin || "";
                sLocationRightLabel = "Inventory Location";
                sLocationRightValue = sDestDisplay || sDest || "";
            } else if (bIsI2O) {
                // Origin is Inventory: the purchase fields are empty on an I2O match,
                // so show the inventory data (Plant / Storage Location / On-Hand Inventory)
                var nInvQty = parseFloat(oRow.Invquantity || oRow.InventoryQty || oRow.OnHandInventory) || 0;
                var sInvUOM = oRow.Invuom || oRow.InventoryUOM || sUOM;
                var sInvLoc = sPlantVal ? (sPlantVal + (sStorageLocVal ? " — " + sStorageLocVal : "")) : sStorageLocVal;
                sOriginDealNumber = "";   // inventory has no deal number
                sOriginLocation = sInvLoc || sOriginDisplay;
                sOriginQty = _fmtQty(nInvQty, sInvUOM);
                sOriginPartner = "";
                sOriginDateDisplay = _fmtDate(sSalesDateVal);   // inventory is available up to the obligation date
                sLocationLeftLabel = "Inventory Location";
                sLocationLeftValue = sOriginDisplay || sOrigin || "";
                sLocationRightLabel = "Obligation Location";
                sLocationRightValue = sDestDisplay || sDest || "";
            }

            var oDialogData = {
                DialogTitle: sDialogTitle,
                Commodity: sCommodity,
                WeekID: sWeekID,
                PurchDealNumber: sPurchDealNumber,
                SalesDealNumber: sSalesDealNumber,
                MatchQtyFormatted: sMatchQtyLabel,
                EditMatchQty: String(nMatchQty),
                NoOfRows: nDefaultRows,
                _uom: sUOM,
                _purchQty: nPurchQty,
                _matchQty: nMatchQty,

                MatchSource: sMatchSource,
                Plant: sPlantVal,
                StorageLocation: sStorageLocVal,

                ShowLocationBoxes: (bIsE2I || bIsI2O || bIsE2I_DAP || bIsI2O_FOB),
                LocationLeftLabel: sLocationLeftLabel,
                LocationLeftValue: sLocationLeftValue,
                LocationRightLabel: sLocationRightLabel,
                LocationRightValue: sLocationRightValue,

                ShowOriginPanel: bShowOriginPanel,
                ShowDestinationPanel: bShowDestinationPanel,

                OriginDealNumber: sOriginDealNumber,
                OriginLocation: sOriginLocation,
                OriginQty: sOriginQty,
                OriginPartner: sOriginPartner,
                OriginDateDisplay: sOriginDateDisplay,

                DestinationDealNumber: sDestinationDealNumber,
                DestinationLocation: sDestinationLocation,
                DestinationQty: sDestinationQty,
                DestinationPartner: sDestinationPartner,

                PurchaseDocument: sPurchDoc,
                PurchaseDocItem: sPurchItem,
                Origin: sOrigin,
                OriginName: sOriginName,
                OriginDisplay: sOriginDisplay,
                PurchScheduleQtyFormatted: _fmtQty(nPurchQty, sPurchUOM),
                PurchSchedDateDisplay: _fmtDate(sPurchDateVal),
                _purchDateVal: sPurchDateVal,
                Supplier: sSupplierName,
                SupplierID: sSupplierID,
                SupplierDisplay: sSupplierDisplay,
                PTransactionType: sPTxType,
                PIncoTerms: sPInco,
                SalesDocument: sSalesDoc,
                SalesDocItem: sSalesItem,
                Destination: sDest,
                DestinationName: sDestName,
                DestinationDisplay: sDestDisplay,
                SalesScheduleQtyFormatted: _fmtQty(nSalesQty, sSalesUOM),
                SalesSchedDateDisplay: _fmtDate(sSalesDateVal),
                _salesDateVal: sSalesDateVal,
                Customer: sCustomerName,
                CustomerID: sCustomerID,
                CustomerDisplay: sCustomerDisplay,
                STransactionType: sSTxType,
                SIncoTerms: sSInco,
                ModeOfTransport: sMoT,
                ModeOfTransportLabel: sMoTLabel,
                _purchStartDate: oStartDate,
                scheduleRows: []
            };

            oDialogData.scheduleRows = this._buildScheduleRows(oStartDate, nDefaultRows, nMatchQty, sUOM, nPurchQty);

            var oExisting = this.getView().getModel("nomDialogModel");
            if (oExisting) { oExisting.setData(oDialogData); }
            else { this.getView().setModel(new JSONModel(oDialogData), "nomDialogModel"); }
        },

        _buildScheduleRows: function (oStart, nCount, nTotalMatchQty, sUOM, nTotalPurchQty) {
            var nEffPurchQty = (nTotalPurchQty && nTotalPurchQty > 0) ? nTotalPurchQty : nTotalMatchQty;

            var nMatchPer = nCount > 0 ? parseFloat((nTotalMatchQty / nCount).toFixed(3)) : 0;
            var nPurchPer = nCount > 0 ? parseFloat((nEffPurchQty / nCount).toFixed(3)) : 0;

            var aDates = [];
            var oCur = new Date(oStart);
            oCur.setUTCHours(0, 0, 0, 0);
            aDates.push(new Date(oCur));
            while (aDates.length < nCount) {
                oCur = this._getNextWorkingDay(oCur);
                aDates.push(new Date(oCur));
            }

            return aDates.map(function (oDate) {
                var sY = oDate.getUTCFullYear();
                var sMo = String(oDate.getUTCMonth() + 1).padStart(2, "0");
                var sD = String(oDate.getUTCDate()).padStart(2, "0");
                return {
                    ScheduleDate: sY + "-" + sMo + "-" + sD,
                    ScheduleQty: String(nMatchPer),
                    PurchScheduleQty: String(nPurchPer),
                    NoOfNominations: 1,
                    TotalScheduleQty: nMatchPer,
                    TotalScheduleQtyFormatted: nMatchPer > 0
                        ? nMatchPer.toLocaleString("en-US") + (sUOM ? " " + sUOM : "") : "",
                    MoT: "", CarrierName: "", CarrierCode: "",
                    ShipperName: "", ShipperCode: "", VehicleId: "", VehicleDesc: ""
                };
            });
        },

        _getNextWorkingDay: function (oDate) {
            var oNext = new Date(oDate);
            oNext.setUTCDate(oNext.getUTCDate() + 1);
            while (oNext.getUTCDay() === 0 || oNext.getUTCDay() === 6) {
                oNext.setUTCDate(oNext.getUTCDate() + 1);
            }
            return oNext;
        },

        // ==================== EDITING & ROW HANDLERS ====================
        onNomNoOfRowsChange: function (oEvent) {
            var oModel = this.getView().getModel("nomDialogModel");
            if (!oModel) { return; }

            var nNew = Math.min(50, Math.max(1,
                parseInt(oEvent.getParameter("value") || oEvent.getSource().getValue(), 10) || 1));
            oModel.setProperty("/NoOfRows", nNew);

            var oStart = oModel.getProperty("/_purchStartDate") || new Date();
            var nMatchQty = parseFloat(oModel.getProperty("/EditMatchQty")) || 0;
            var nPurchQty = parseFloat(oModel.getProperty("/_purchQty")) || 0;
            var nEffPurchQty = nPurchQty > 0 ? nPurchQty : nMatchQty;
            var sUOM = oModel.getProperty("/_uom") || "";

            var aCur = oModel.getProperty("/scheduleRows") || [];
            var nCur = aCur.length;
            if (nNew === nCur) { return; }

            var nMatchPer = nNew > 0 ? parseFloat((nMatchQty / nNew).toFixed(3)) : 0;
            var nPurchPer = nNew > 0 ? parseFloat((nEffPurchQty / nNew).toFixed(3)) : 0;

            var aNew;
            if (nNew > nCur) {
                aNew = aCur.slice();
                var oLast = nCur > 0
                    ? new Date(aCur[nCur - 1].ScheduleDate + "T00:00:00Z")
                    : oStart;
                for (var i = 0; i < nNew - nCur; i++) {
                    oLast = this._getNextWorkingDay(oLast);
                    var sY = oLast.getUTCFullYear();
                    var sMo = String(oLast.getUTCMonth() + 1).padStart(2, "0");
                    var sD = String(oLast.getUTCDate()).padStart(2, "0");
                    aNew.push({
                        ScheduleDate: sY + "-" + sMo + "-" + sD,
                        ScheduleQty: String(nMatchPer),
                        PurchScheduleQty: String(nPurchPer),
                        NoOfNominations: 1,
                        TotalScheduleQty: 0, TotalScheduleQtyFormatted: "",
                        MoT: "", CarrierName: "", CarrierCode: "",
                        ShipperName: "", ShipperCode: "", VehicleId: "", VehicleDesc: ""
                    });
                }
            } else {
                aNew = aCur.slice(0, nNew);
            }

            // Re-spread quantities evenly across all rows
            aNew.forEach(function (r) {
                r.ScheduleQty = String(nMatchPer);
                r.PurchScheduleQty = String(nPurchPer);
                r.TotalScheduleQty = nMatchPer;
                r.TotalScheduleQtyFormatted = nMatchPer > 0
                    ? nMatchPer.toLocaleString("en-US") + (sUOM ? " " + sUOM : "") : "";
            });

            oModel.setProperty("/scheduleRows", aNew);
        },

        onNomMatchQtyChange: function (oEvent) {
            var oModel = this.getView().getModel("nomDialogModel");
            if (!oModel) { return; }

            var nNew = parseFloat((oEvent.getParameter("value") || "").replace(/,/g, ""));
            if (isNaN(nNew) || nNew < 0) {
                MessageToast.show("Please enter a valid positive number.");
                return;
            }

            var sUOM = oModel.getProperty("/_uom") || "";
            var nPurchQty = parseFloat(oModel.getProperty("/_purchQty")) || 0;
            var nEffPurchQty = nPurchQty > 0 ? nPurchQty : nNew;

            oModel.setProperty("/EditMatchQty", String(nNew));
            oModel.setProperty("/MatchQtyFormatted",
                nNew.toLocaleString("en-US") + (sUOM ? " " + sUOM : ""));

            var sCommodity = oModel.getProperty("/Commodity") || "";
            var sWeekID = oModel.getProperty("/WeekID") || "";
            oModel.setProperty("/DialogTitle",
                "Create Nomination" +
                (sCommodity ? " \u2014 " + sCommodity : "") +
                (sWeekID ? " \u2014 " + sWeekID : "") +
                " \u2014 " + nNew.toLocaleString("en-US") + (sUOM ? " " + sUOM : ""));

            var aRows = oModel.getProperty("/scheduleRows") || [];
            var nRows = aRows.length || 1;
            var nMatchPer = parseFloat((nNew / nRows).toFixed(3));
            var nPurchPer = parseFloat((nEffPurchQty / nRows).toFixed(3));

            aRows.forEach(function (r) {
                r.ScheduleQty = String(nMatchPer);
                r.PurchScheduleQty = String(nPurchPer);
                r.TotalScheduleQty = nMatchPer;
                r.TotalScheduleQtyFormatted = nMatchPer > 0
                    ? nMatchPer.toLocaleString("en-US") + (sUOM ? " " + sUOM : "") : "";
            });
            oModel.setProperty("/scheduleRows", aRows);
        },

        onNomRowQtyChange: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext("nomDialogModel");
            var oModel = this.getView().getModel("nomDialogModel");
            if (!oCtx || !oModel) { return; }
            var sPath = oCtx.getPath(), oRow = oModel.getProperty(sPath);
            var nQty = parseFloat((oEvent.getParameter("value") || "").replace(/,/g, "")) || 0;
            var nNoms = parseInt(oRow.NoOfNominations, 10) || 1;
            var sUOM = oModel.getProperty("/_uom") || "";
            var nTotal = parseFloat((nQty * nNoms).toFixed(3));
            oModel.setProperty(sPath + "/TotalScheduleQty", nTotal);
            oModel.setProperty(sPath + "/TotalScheduleQtyFormatted", nTotal > 0 ? nTotal.toLocaleString("en-US") + (sUOM ? " " + sUOM : "") : "");
        },

        onRemoveNominationRow: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext("nomDialogModel");
            if (!oCtx) { return; }

            var oModel = this.getView().getModel("nomDialogModel");
            var aParts = oCtx.getPath().split("/");
            var nIdx = parseInt(aParts[aParts.length - 1], 10);
            var aRows = oModel.getProperty("/scheduleRows") || [];

            if (aRows.length <= 1) { MessageToast.show("Cannot remove the last row."); return; }

            aRows.splice(nIdx, 1);

            var nMatchQty = parseFloat(oModel.getProperty("/EditMatchQty")) || 0;
            var nPurchQty = parseFloat(oModel.getProperty("/_purchQty")) || 0;
            var nEffPurchQty = nPurchQty > 0 ? nPurchQty : nMatchQty;
            var sUOM = oModel.getProperty("/_uom") || "";
            var nRows = aRows.length;

            var nMatchPer = nRows > 0 ? parseFloat((nMatchQty / nRows).toFixed(3)) : 0;
            var nPurchPer = nRows > 0 ? parseFloat((nEffPurchQty / nRows).toFixed(3)) : 0;

            aRows.forEach(function (r) {
                r.ScheduleQty = String(nMatchPer);
                r.PurchScheduleQty = String(nPurchPer);
                r.TotalScheduleQty = nMatchPer;
                r.TotalScheduleQtyFormatted = nMatchPer > 0
                    ? nMatchPer.toLocaleString("en-US") + (sUOM ? " " + sUOM : "") : "";
            });

            oModel.setProperty("/NoOfRows", nRows);
            oModel.setProperty("/scheduleRows", aRows);
            MessageToast.show("Row removed. Total rows: " + nRows);
        },

        onNomDialogCancel: function () {
            if (this._oNomDialog) {
                this._oNomDialog.close();
            }
        },

        onNomRowMoTChange: function (oEvent) {
            var oSelect = oEvent.getSource();
            var sKey = oSelect.getSelectedKey();
            var oCtx = oSelect.getBindingContext("nomDialogModel");
            var oModel = this.getView().getModel("nomDialogModel");
            if (!oCtx || !oModel) { return; }
            var sPath = oCtx.getPath();
            oModel.setProperty(sPath + "/MoT", sKey);
        },

        // ==================== SUBMIT HANDLER & PAYLOAD BUILDER ====================
        onNomDialogSubmit: function () {
            var oView = this.getView();
            var oModel = oView.getModel("nomDialogModel");
            if (!oModel) { return; }

            var aRows = oModel.getProperty("/scheduleRows") || [];
            var sMissing = [];

            aRows.forEach(function (r, idx) {
                if (!r.ScheduleDate) {
                    sMissing.push("Row " + (idx + 1) + ": Schedule Date is required.");
                }
                if (!r.ScheduleQty || parseFloat(r.ScheduleQty) <= 0) {
                    sMissing.push("Row " + (idx + 1) + ": Schedule Qty must be > 0.");
                }
            });

            if (sMissing.length) {
                MessageBox.error(
                    "Please fix the following issues before submitting:\n\n" + sMissing.join("\n"),
                    { title: "Validation Errors" }
                );
                return;
            }

            var aPayloads = this._buildNominationPayload(oModel, aRows);
            if (!aPayloads || !aPayloads.length) { return; }

            Log.info(
                "[NomCreate] " + aPayloads.length + " nomination(s) to submit. First payload preview:\n" +
                JSON.stringify({
                    mot: aPayloads[0].mot,
                    uom: aPayloads[0].uom,
                    vehicleno: aPayloads[0].vehicleno,
                    carrier: aPayloads[0].carrier,
                    shipper: aPayloads[0].shipper,
                    itemCount: (aPayloads[0].to_items && aPayloads[0].to_items.results) ? aPayloads[0].to_items.results.length : 0
                }, null, 2)
            );

            var oODataModel = (this.getOwnerComponent() && this.getOwnerComponent().getModel()) || this.getView().getModel();
            var that = this;

            if (this._oNomDialog) { this._oNomDialog.setBusy(true); }

            // ── SINGLE nomination ────────────────────────────────────────────────────
            if (aPayloads.length === 1) {
                oODataModel.create("/NomCreate", aPayloads[0], {
                    success: function (oData, oResponse) {
                        if (that._oNomDialog) {
                            that._oNomDialog.setBusy(false);
                        }
                        var sMessageText = "";
                        try {
                            var sSapMessage =
                                (oResponse && oResponse.headers && (oResponse.headers["sap-message"] || oResponse.headers["SAP-Message"]));
                            if (sSapMessage) {
                                var oSapMsg = JSON.parse(sSapMessage);
                                if (oSapMsg.message) {
                                    sMessageText += "• " + oSapMsg.message + "\n\n";
                                }
                                if (oSapMsg.details && oSapMsg.details.length) {
                                    var oUniqueMessages = {};
                                    oSapMsg.details.forEach(function (oDetail) {
                                        if (
                                            oDetail.message &&
                                            !oUniqueMessages[oDetail.message]
                                        ) {
                                            oUniqueMessages[oDetail.message] = true;
                                            sMessageText += "• " + oDetail.message + "\n";
                                        }
                                    });
                                }
                            }
                        } catch (e) {
                            Log.error("SAP Message Parse Error", e);
                            sMessageText = "1 nomination created successfully.";
                        }

                        // Record newly created nomination key for prioritization
                        that._aLastCreatedNominationKeys = that._aLastCreatedNominationKeys || [];
                        var sNewNomKey = (oData && (oData.NominationKey || oData.Nomnum || oData.Nomination || oData.nomination)) || "";
                        if (!sNewNomKey && sSapMessage) {
                            var aNomMatch = sSapMessage.match(/nomination\s*([0-9A-Za-z_-]+)/i);
                            if (aNomMatch && aNomMatch[1]) {
                                sNewNomKey = aNomMatch[1];
                            }
                        }
                        if (sNewNomKey) {
                            that._aLastCreatedNominationKeys.unshift(String(sNewNomKey).trim());
                        }

                        MessageBox.information(
                            sMessageText || "1 nomination created successfully.",
                            {
                                title: "Nomination Messages",
                                onClose: function () {
                                    if (that._oNomDialog) {
                                        that._oNomDialog.close();
                                    }
                                    var oMST = that.byId("MainPnlFra013--matchTbl") || that.byId("matchTbl");
                                    if (oMST) {
                                        var oBinding = oMST.getBinding("items");
                                        if (oBinding) { oBinding.refresh(); }
                                    }
                                    if (typeof that._applyPositionFilters === "function") {
                                        that._applyPositionFilters();
                                    }
                                    if (typeof that._applyNominationFilters === "function") {
                                        that._applyNominationFilters();
                                    }
                                }
                            }
                        );
                    },
                    error: function (oError) {
                        if (that._oNomDialog) { that._oNomDialog.setBusy(false); }
                        var sMessageText = that._extractODataError(oError);
                        MessageBox.error(
                            sMessageText,
                            {
                                title: "Nomination Messages"
                            }
                        );
                    }
                });
                return;
            }

            // ── MULTIPLE nominations — OData V2 batch ────────────────────────────────
            var sGroupId = "nomCreateBatch";
            oODataModel.setUseBatch(true);
            oODataModel.setDeferredGroups([sGroupId]);
            // Each nomination is its own change set so they succeed/fail independently
            aPayloads.forEach(function (oPayload, nIdx) {
                oODataModel.create("/NomCreate", oPayload, {
                    groupId: sGroupId,
                    changeSetId: "cs_nom_" + nIdx
                });
            });

            oODataModel.submitChanges({
                groupId: sGroupId,
                success: function (oData) {
                    if (that._oNomDialog) { that._oNomDialog.setBusy(false); }
                    oODataModel.setDeferredGroups([]);

                    var aErrors = that._parseBatchErrors(oData);

                    // Record newly created nomination keys from batch response
                    that._aLastCreatedNominationKeys = that._aLastCreatedNominationKeys || [];
                    if (oData && oData.__batchResponses) {
                        oData.__batchResponses.forEach(function (oBatchResp) {
                            if (oBatchResp && oBatchResp.__changeResponses) {
                                oBatchResp.__changeResponses.forEach(function (oChg) {
                                    var oChgData = oChg && oChg.data;
                                    var sKey = (oChgData && (oChgData.NominationKey || oChgData.Nomnum || oChgData.Nomination || oChgData.nomination)) || "";
                                    if (!sKey && oChg.headers) {
                                        var sHdrMsg = oChg.headers["sap-message"] || oChg.headers["SAP-Message"] || "";
                                        var aM = sHdrMsg.match(/nomination\s*([0-9A-Za-z_-]+)/i);
                                        if (aM && aM[1]) { sKey = aM[1]; }
                                    }
                                    if (sKey) {
                                        that._aLastCreatedNominationKeys.unshift(String(sKey).trim());
                                    }
                                });
                            }
                        });
                    }

                    if (aErrors.length) {
                        var nFailed = aErrors.length;
                        var nOk = aPayloads.length - nFailed;
                        oODataModel.resetChanges();

                        Log.error("[NomCreate Batch] " + nFailed + " changeset(s) failed:\n\u2022 " + aErrors.join("\n\u2022 "));
                        MessageBox.error(
                            nFailed + " of " + aPayloads.length + " nomination(s) failed to save" +
                            (nOk > 0 ? " (" + nOk + " succeeded)" : "") + ":\n\n\u2022 " +
                            aErrors.join("\n\u2022 "),
                            {
                                title: "Submit Error",
                                onClose: function () {
                                    if (nOk > 0) {
                                        var oMST = that.byId("MainPnlFra013--matchTbl") || that.byId("matchTbl");
                                        if (oMST) {
                                            var oBinding = oMST.getBinding("items");
                                            if (oBinding) { oBinding.refresh(); }
                                        }
                                        if (typeof that._applyPositionFilters === "function") {
                                            that._applyPositionFilters();
                                        }
                                        if (typeof that._applyNominationFilters === "function") {
                                            that._applyNominationFilters();
                                        }
                                    }
                                }
                            }
                        );
                        return;
                    }

                    MessageBox.success(
                        aPayloads.length + " nomination(s) created successfully.",
                        {
                            onClose: function () {
                                if (that._oNomDialog) {
                                    that._oNomDialog.close();
                                }
                                var oMST = that.byId("MainPnlFra013--matchTbl") || that.byId("matchTbl");
                                if (oMST) {
                                    var oBinding = oMST.getBinding("items");
                                    if (oBinding) { oBinding.refresh(); }
                                }
                                if (typeof that._applyPositionFilters === "function") {
                                    that._applyPositionFilters();
                                }
                                if (typeof that._applyNominationFilters === "function") {
                                    that._applyNominationFilters();
                                }
                            }
                        }
                    );
                },
                error: function (oError) {
                    if (that._oNomDialog) { that._oNomDialog.setBusy(false); }
                    oODataModel.setDeferredGroups([]);
                    oODataModel.resetChanges();
                    var sDetail = that._extractODataError(oError);
                    Log.error("[NomCreate Batch] HTTP " + (oError && oError.statusCode ? oError.statusCode : "?") + " — " + sDetail);
                    MessageBox.error(
                        "Failed to submit " + aPayloads.length + " nominations.\n\n" + sDetail,
                        { title: "Submit Error" }
                    );
                }
            });
        },

        _buildNominationPayload: function (oModel, aRows) {
            var sMoT = oModel.getProperty("/ModeOfTransport") || "";
            var sUOM = oModel.getProperty("/_uom") || "";
            var sCommodity = oModel.getProperty("/Commodity") || "";
            var sOrigin = oModel.getProperty("/Origin") || "";
            var sDestination = oModel.getProperty("/Destination") || "";
            var sPurchDoc = oModel.getProperty("/PurchaseDocument") || "";
            var sPurchItem = oModel.getProperty("/PurchaseDocItem") || "";
            var sSalesDoc = oModel.getProperty("/SalesDocument") || "";
            var sSalesItem = oModel.getProperty("/SalesDocItem") || "";
            var sPInco = oModel.getProperty("/PIncoTerms") || "";
            var sSInco = oModel.getProperty("/SIncoTerms") || "";

            var sMatchSource = oModel.getProperty("/MatchSource") || "";
            var sPlant = oModel.getProperty("/Plant") || "";
            var sStorageLoc = oModel.getProperty("/StorageLocation") || "";
            var bIsE2I = (sMatchSource === "E2I");
            var bIsI2O = (sMatchSource === "I2O");
            var bIsE2I_DAP = (sMatchSource === "E2I" && sPInco === "DAP");
            var bIsI2O_FOB = (sMatchSource === "I2O" && sSInco === "FOB");

            var sPurchTxType = "P";
            var sSalesTxType = "S";
            var sInvTxType = "I";

            var bHasPurch = !!(sPurchDoc || sPurchItem);
            var bHasSales = !!(sSalesDoc || sSalesItem);
            var bHasInv = (bIsE2I || bIsI2O) && !!(sPlant || sStorageLoc);

            if (!bHasPurch && !bHasSales && !bHasInv) {
                MessageBox.error(
                    "Cannot create nominations: no Purchase, Sales, or Inventory reference found " +
                    "in the selected match.\n\nEnsure the matched position has at least one document reference.",
                    { title: "Create Nominations \u2014 Missing Document Reference" }
                );
                return null;
            }

            var aPayloads = [];
            var aSkipped = [];

            aRows.forEach(function (r, nIdx) {
                var sSchedDate = r.ScheduleDate || "";
                var oSchedDate = null;
                if (sSchedDate) {
                    var aParts = sSchedDate.split("-");
                    if (aParts.length === 3) {
                        var oUTC = new Date(Date.UTC(
                            parseInt(aParts[0], 10),
                            parseInt(aParts[1], 10) - 1,
                            parseInt(aParts[2], 10)
                        ));
                        if (!isNaN(oUTC.getTime())) { oSchedDate = oUTC; }
                    }
                }
                if (!oSchedDate) {
                    aSkipped.push("Row " + (nIdx + 1) + ": invalid or missing schedule date (" + (sSchedDate || "empty") + ").");
                    return;
                }

                var nSchedQtyRow = parseFloat(r.ScheduleQty || 0);
                if (!nSchedQtyRow || nSchedQtyRow <= 0) {
                    aSkipped.push("Row " + (nIdx + 1) + ": schedule quantity is zero or missing.");
                    return;
                }
                var sSchedQty = nSchedQtyRow.toFixed(3);

                var sRowMoT = r.MoT || sMoT || "";
                var sRowVehicle = r.VehicleId || "";
                var sRowCarrier = r.CarrierCode || "";
                var sRowShipper = r.ShipperCode || "";

                var aItems = [];

                if (bIsE2I) {
                    // E2I : Entitlement (P) → Inventory (I)
                    if (bHasPurch) {
                        aItems.push({
                            refdoc: sPurchDoc,
                            refdocitem: sPurchItem,
                            scheddate: oSchedDate,
                            schedqty: sSchedQty,
                            scheduom: sUOM,
                            schedtype: "ZO",
                            rdi: "K",
                            schedmat: sCommodity,
                            locid: sOrigin,
                            incoterms: sPInco,
                            transtype: sPurchTxType
                        });
                    }
                    if (!bIsE2I_DAP && bHasInv) {
                        aItems.push({
                            refdoc: "",
                            refdocitem: "",
                            scheddate: oSchedDate,
                            schedqty: sSchedQty,
                            scheduom: sUOM,
                            schedtype: "ZD",
                            rdi: "X",
                            schedmat: sCommodity,
                            locid: sDestination,
                            incoterms: "DAP",
                            transtype: sInvTxType
                        });
                    }
                } else if (bIsI2O) {
                    // I2O : Inventory (I) → Obligation (S)
                    if (!bIsI2O_FOB && bHasInv) {
                        aItems.push({
                            refdoc: "",
                            refdocitem: "",
                            scheddate: oSchedDate,
                            schedqty: sSchedQty,
                            scheduom: sUOM,
                            schedtype: "ZO",
                            rdi: "I",
                            schedmat: sCommodity,
                            locid: sOrigin,
                            incoterms: "FOB",
                            transtype: sInvTxType
                        });
                    }
                    if (bHasSales) {
                        aItems.push({
                            refdoc: sSalesDoc,
                            refdocitem: sSalesItem,
                            scheddate: oSchedDate,
                            schedqty: sSchedQty,
                            scheduom: sUOM,
                            schedtype: "ZD",
                            rdi: "G",
                            schedmat: sCommodity,
                            locid: sDestination,
                            incoterms: sSInco,
                            transtype: sSalesTxType
                        });
                    }
                } else {
                    // E2O : standard bilateral
                    if (bHasPurch) {
                        aItems.push({
                            refdoc: sPurchDoc,
                            refdocitem: sPurchItem,
                            scheddate: oSchedDate,
                            schedqty: sSchedQty,
                            scheduom: sUOM,
                            schedtype: "ZO",
                            rdi: "K",
                            schedmat: sCommodity,
                            locid: sOrigin,
                            incoterms: sPInco,
                            transtype: sPurchTxType
                        });
                    }
                    if (bHasSales) {
                        aItems.push({
                            refdoc: sSalesDoc,
                            refdocitem: sSalesItem,
                            scheddate: oSchedDate,
                            schedqty: sSchedQty,
                            scheduom: sUOM,
                            schedtype: "ZD",
                            rdi: "G",
                            schedmat: sCommodity,
                            locid: sDestination,
                            incoterms: sSInco,
                            transtype: sSalesTxType
                        });
                    }
                }

                aPayloads.push({
                    mot: sRowMoT,
                    uom: sUOM,
                    vehicleno: sRowVehicle,
                    carrier: sRowCarrier,
                    shipper: sRowShipper,
                    to_items: aItems
                });
            });

            if (aSkipped.length) {
                MessageToast.show(aSkipped.length + " row(s) skipped — check console for details.");
                aSkipped.forEach(function (s) { Log.warning("[NomPayload] " + s); });
            }

            if (!aPayloads.length) {
                MessageBox.error(
                    "No valid schedule rows could be included in the payload.\n\n" +
                    (aSkipped.length
                        ? "Issues found:\n\u2022 " + aSkipped.join("\n\u2022 ")
                        : "Check that rows have a valid date and quantity > 0."),
                    { title: "Create Nominations \u2014 No Valid Rows" }
                );
                return null;
            }

            return aPayloads;
        },

        // ── Cross-App Navigation helpers ─────────────────────────────────────────
        navToCreateDeals: function () {
            this._navigateToIntent("CommodityManagementDeal", "create");
        },

        // // Edit Deal: requires exactly one selected deal and passes its number to the target app


// navToEditDeals: async function () {

//     var oTable = this.byId("MainPnlFra011--DlPnl2Tbl051") ||
//                  this.byId("DlPnl2Tbl051");

//     var aSelectedItems = oTable && oTable.getSelectedItems
//         ? oTable.getSelectedItems()
//         : [];

//     if (aSelectedItems.length === 0) {
//         MessageBox.warning("Please select a deal to edit.");
//         return;
//     }

//     if (aSelectedItems.length > 1) {
//         MessageBox.warning("Please select only one deal.");
//         return;
//     }

//     var oCtx = aSelectedItems[0]
//         .getBindingContext("DealDetailData");

//     var sDealId = oCtx
//         ? String(oCtx.getProperty("DealId") || "").trim()
//         : "";

//     if (!sDealId) {
//         MessageBox.error("The selected row has no Deal ID.");
//         return;
//     }

//     try {

//         var oCrossAppNav =
//             await sap.ushell.Container.getServiceAsync(
//                 "CrossApplicationNavigation"
//             );

//         oCrossAppNav.toExternal({
//             target: {
//                 semanticObject: "CommodityManagementDeal",
//                 action: "lookup"
//             },
//             params: {
//                 DealId: [sDealId]
//             }
//         });

//     } catch (oError) {

//     console.error("Cross App Navigation Error:", oError);

//     MessageBox.error(
//         "Navigation Failed: " +
//         (oError.message || oError.toString())
//     );

// }
// },

        // navToEditDeals: function () {
        //     var oTable = this.byId("MainPnlFra011--DlPnl2Tbl051") || this.byId("DlPnl2Tbl051");
        //     var aSelectedItems = (oTable && typeof oTable.getSelectedItems === "function") ? oTable.getSelectedItems() : [];

        //     if (aSelectedItems.length === 0) {
        //         MessageBox.warning("Please select a deal to edit.", {
        //             title: "No Deal Selected"
        //         });
        //         return;
        //     }
        //     if (aSelectedItems.length > 1) {
        //         MessageBox.warning("Please select only one deal to edit.", {
        //             title: "Multiple Deals Selected"
        //         });
        //         return;
        //     }

        //     var oCtx = aSelectedItems[0].getBindingContext("DealDetailData");
        //     var sDealId = oCtx ? String(oCtx.getProperty("DealId") || "").trim() : "";
        //     if (!sDealId) {
        //         MessageBox.error("The selected row has no Deal ID.");
        //         return;
        //     }

        //     // Startup parameters: the target app pre-fills the filter whose name matches
        //     var mParams = {};
        //     DEAL_NAV_PARAM_NAMES.forEach(function (sName) {
        //         mParams[sName] = sDealId;
        //     });

        //     this._navigateToIntent("CommodityManagementDeal", "lookup", mParams);
        // },
        navToEditDeals: function () {
    var oTable = this.byId("MainPnlFra011--DlPnl2Tbl051") || this.byId("DlPnl2Tbl051");
    var aSelectedItems = (oTable && typeof oTable.getSelectedItems === "function") ? oTable.getSelectedItems() : [];

    if (aSelectedItems.length === 0) {
        MessageBox.warning("Please select a deal to edit.", {
            title: "No Deal Selected"
        });
        return;
    }
    if (aSelectedItems.length > 1) {
        MessageBox.warning("Please select only one deal to edit.", {
            title: "Multiple Deals Selected"
        });
        return;
    }

    var oCtx = aSelectedItems[0].getBindingContext() || aSelectedItems[0].getBindingContext("DealDetailData");
    var sDealId = oCtx ? String(oCtx.getProperty("DealId") || "").trim() : "";
    if (!sDealId) {
        MessageBox.error("The selected row has no Deal ID.");
        return;
    }

    // Open the deal's detail page directly using the app-specific route
    var sRoute = DEAL_DETAIL_ROUTE.replace("{0}", encodeURIComponent(sDealId));

   this._navigateToIntent("CommodityManagementDeal", "display", null, sRoute);
},
        

        navToSearchDeals: function () {
            this._navigateToIntent("CommodityManagementDeal", "lookup");
        },

        navToCreateNomination: function () {
            this._navigateToIntent("Nomination", "create");
        },

        navToCreateTicket: function () {
            var oView = this.getView();
            var that = this;

            var oTable = this.byId("MainPnlFra015--NomPnl2Tbl062") || this.byId("NomPnl2Tbl062");
            if (!oTable) {
                MessageBox.error("Nomination Details table not found.");
                return;
            }

            var aSelectedItems = (typeof oTable.getSelectedItems === "function") ? oTable.getSelectedItems() : [];
            if (!aSelectedItems || aSelectedItems.length === 0) {
                MessageBox.warning("Please select at least one nomination row to create a ticket.", {
                    title: "No Nomination Selected"
                });
                return;
            }

            // Map selected nomination rows into ticketModel items
            var aItems = [];
            aSelectedItems.forEach(function (oItem) {
                var oCtx = (oItem.getBindingContext("NomDetailsData") || oItem.getBindingContext());
                if (!oCtx) { return; }
                var oRow = oCtx.getObject() || {};
                var oSchedDate = _parseDate(oRow.ScheduleDate) || new Date();

                aItems.push({
                    nomtk: oRow.NominationKey || "",
                    nomitem: oRow.NominationItem || "",
                    locationName: oRow.LocationName || oRow.Locationid || "",
                    // Scheduled material = product, not commodity
                    schedmat: oRow.ScheduleProduct || oRow.DemandProduct || "",
                    scheduom: oRow.Uom || oRow.AUom || "",
                    schedqty: oRow.ScheduledQuantity != null ? String(oRow.ScheduledQuantity) : (oRow.ActualScheduleQuantity != null ? String(oRow.ActualScheduleQuantity) : ""),
                    postingDate: new Date(oSchedDate.getTime()),
                    startDate: new Date(oSchedDate.getTime()),
                    endDate: new Date(oSchedDate.getTime()),
                    schedDate: oSchedDate,
                    _raw: oRow
                });
            });

            if (aItems.length === 0) {
                MessageBox.warning("No valid nomination data found for selected rows.");
                return;
            }

            var sCarrier = "";
            for (var i = 0; i < aItems.length; i++) {
                if (aItems[i]._raw && aItems[i]._raw.Carrier) {
                    sCarrier = aItems[i]._raw.Carrier;
                    break;
                }
            }

            var oTicketData = {
                ticketNo: "",
                carrier: sCarrier,
                itemCount: aItems.length,
                items: aItems
            };

            var oTicketModel = oView.getModel("ticketModel");
            if (!oTicketModel) {
                oTicketModel = new JSONModel(oTicketData);
                oView.setModel(oTicketModel, "ticketModel");
            } else {
                oTicketModel.setData(oTicketData);
            }

            // Lazy load the CreateTicketDialog fragment once
            if (!this._pCreateTicketDialog) {
                this._pCreateTicketDialog = Fragment.load({
                    id: oView.getId(),
                    name: "genslogiques.logisticsdashboard.fragments.CreateTicketDialog",
                    controller: this
                }).then(function (oDialog) {
                    oView.addDependent(oDialog);
                    that._oCreateTicketDialog = oDialog;
                    return oDialog;
                }).catch(function (oErr) {
                    Log.error("Error loading CreateTicketDialog fragment:", oErr);
                    MessageBox.error("Failed to load Create Ticket dialog: " + (oErr && oErr.message ? oErr.message : oErr));
                    that._pCreateTicketDialog = null;
                });
            }

            this._pCreateTicketDialog.then(function (oDialog) {
                if (oDialog) {
                    // Reset valueState on Ticket No input if present
                    var oExtInput = that.byId(oView.getId() + "--_IDGenInput5") || Element.getElementById(oView.getId() + "--_IDGenInput5");
                    if (oExtInput && typeof oExtInput.setValueState === "function") {
                        oExtInput.setValueState("None");
                        oExtInput.setValueStateText("");
                    }
                    oDialog.open();
                }
            });
        },

        onCloseTicketDialog: function () {
            if (this._oCreateTicketDialog) {
                this._oCreateTicketDialog.close();
            }
        },

        onPostingDateChange: function (oEvent) {
            var oDP = oEvent.getSource();
            var oCtx = oDP.getBindingContext("ticketModel");
            if (!oCtx) { return; }
            var oModel = oCtx.getModel();
            var sPath = oCtx.getPath();

            var dPosting = oDP.getDateValue();
            var dSched = oModel.getProperty(sPath + "/schedDate");

            if (!dPosting) {
                oDP.setValueState("Error");
                oDP.setValueStateText("Posting Date is required.");
                return;
            }

            var dPostDay = _toStartOfDay(dPosting);
            var dSchedDay = _toStartOfDay(dSched);

            // Posting Date has ceiling of nomination Schedule Date
            if (dSchedDay && dPostDay > dSchedDay) {
                oDP.setValueState("Error");
                oDP.setValueStateText("Posting Date cannot be after Schedule Date (" + (dSched ? dSched.toLocaleDateString() : "") + ").");
                return;
            }

            oDP.setValueState("None");
            oDP.setValueStateText("");

            // Rule 3: Changing Posting Date syncs End Date
            var dNewEnd = new Date(dPosting.getTime());
            oModel.setProperty(sPath + "/endDate", dNewEnd);

            // Rule 4: Start Date must not be after End Date
            var dStart = oModel.getProperty(sPath + "/startDate");
            var dStartDay = _toStartOfDay(dStart);
            if (dStartDay && dStartDay > dPostDay) {
                oModel.setProperty(sPath + "/startDate", new Date(dPosting.getTime()));
            }
        },

        onEndDateChange: function (oEvent) {
            var oDP = oEvent.getSource();
            var oCtx = oDP.getBindingContext("ticketModel");
            if (!oCtx) { return; }
            var oModel = oCtx.getModel();
            var sPath = oCtx.getPath();

            var dEnd = oDP.getDateValue();
            var dSched = oModel.getProperty(sPath + "/schedDate");

            if (!dEnd) {
                oDP.setValueState("Error");
                oDP.setValueStateText("End Date is required.");
                return;
            }

            var dEndDay = _toStartOfDay(dEnd);
            var dSchedDay = _toStartOfDay(dSched);

            // End Date has ceiling of nomination Schedule Date
            if (dSchedDay && dEndDay > dSchedDay) {
                oDP.setValueState("Error");
                oDP.setValueStateText("End Date cannot be after Schedule Date (" + (dSched ? dSched.toLocaleDateString() : "") + ").");
                return;
            }

            oDP.setValueState("None");
            oDP.setValueStateText("");

            // Rule 3: Changing End Date syncs Posting Date
            var dNewPosting = new Date(dEnd.getTime());
            oModel.setProperty(sPath + "/postingDate", dNewPosting);

            // Rule 4: Start Date must not be after End Date
            var dStart = oModel.getProperty(sPath + "/startDate");
            var dStartDay = _toStartOfDay(dStart);
            if (dStartDay && dStartDay > dEndDay) {
                oModel.setProperty(sPath + "/startDate", new Date(dEnd.getTime()));
            }
        },

        onStartDateChange: function (oEvent) {
            var oDP = oEvent.getSource();
            var oCtx = oDP.getBindingContext("ticketModel");
            if (!oCtx) { return; }
            var oModel = oCtx.getModel();
            var sPath = oCtx.getPath();

            var dStart = oDP.getDateValue();
            var dEnd = oModel.getProperty(sPath + "/endDate");

            if (!dStart) {
                oDP.setValueState("Error");
                oDP.setValueStateText("Start Date is required.");
                return;
            }

            var dStartDay = _toStartOfDay(dStart);
            var dEndDay = _toStartOfDay(dEnd);

            // Rule 4: Start Date must not be after End Date
            if (dEndDay && dStartDay > dEndDay) {
                oDP.setValueState("Error");
                oDP.setValueStateText("Start Date cannot be after End Date (" + (dEnd ? dEnd.toLocaleDateString() : "") + ").");
                return;
            }

            oDP.setValueState("None");
            oDP.setValueStateText("");
        },

        onSubmitTicket: function () {
            var oView = this.getView();
            var oModel = oView.getModel("ticketModel");
            if (!oModel) { return; }

            var sTicketNo = String(oModel.getProperty("/ticketNo") || "").trim();
            var sCarrier = String(oModel.getProperty("/carrier") || "").trim();
            var aItems = oModel.getProperty("/items") || [];

            // 1. Validate Ext Ticket No
            var oTicketInput = this.byId(oView.getId() + "--_IDGenInput5") || Element.getElementById(oView.getId() + "--_IDGenInput5");
            if (!sTicketNo) {
                if (oTicketInput && typeof oTicketInput.setValueState === "function") {
                    oTicketInput.setValueState("Error");
                    oTicketInput.setValueStateText("Ext Ticket No is required.");
                }
                MessageBox.error("Please enter an Ext Ticket No.", {
                    title: "Validation Error"
                });
                return;
            } else if (oTicketInput && typeof oTicketInput.setValueState === "function") {
                oTicketInput.setValueState("None");
                oTicketInput.setValueStateText("");
            }

            // 2. Validate Items
            if (!aItems || aItems.length === 0) {
                MessageBox.error("No nomination items found in the ticket.", {
                    title: "Validation Error"
                });
                return;
            }

            var aErrors = [];

            aItems.forEach(function (oRow, idx) {
                var sPrefix = "Item " + (idx + 1) + " (" + (oRow.nomtk || "") + "/" + (oRow.nomitem || "") + "): ";

                var nQty = parseFloat(oRow.schedqty);
                if (isNaN(nQty) || nQty <= 0) {
                    aErrors.push(sPrefix + "Sched Qty must be a valid number greater than 0.");
                }

                if (!oRow.postingDate || !(oRow.postingDate instanceof Date) || isNaN(oRow.postingDate.getTime())) {
                    aErrors.push(sPrefix + "Posting Date is required.");
                }
                if (!oRow.startDate || !(oRow.startDate instanceof Date) || isNaN(oRow.startDate.getTime())) {
                    aErrors.push(sPrefix + "Start Date is required.");
                }
                if (!oRow.endDate || !(oRow.endDate instanceof Date) || isNaN(oRow.endDate.getTime())) {
                    aErrors.push(sPrefix + "End Date is required.");
                }

                if (oRow.postingDate && oRow.endDate && oRow.startDate) {
                    var dPostingDay = _toStartOfDay(oRow.postingDate);
                    var dStartDay = _toStartOfDay(oRow.startDate);
                    var dEndDay = _toStartOfDay(oRow.endDate);
                    var dSchedDay = _toStartOfDay(oRow.schedDate);

                    if (dSchedDay && dPostingDay > dSchedDay) {
                        aErrors.push(sPrefix + "Posting Date cannot be after Schedule Date (" + (oRow.schedDate ? oRow.schedDate.toLocaleDateString() : "") + ").");
                    }
                    if (dSchedDay && dEndDay > dSchedDay) {
                        aErrors.push(sPrefix + "End Date cannot be after Schedule Date (" + (oRow.schedDate ? oRow.schedDate.toLocaleDateString() : "") + ").");
                    }
                    if (dStartDay > dEndDay) {
                        aErrors.push(sPrefix + "Start Date cannot be after End Date.");
                    }
                }
            });

            if (aErrors.length > 0) {
                MessageBox.error(
                    "Please resolve the following issue(s) before submitting:\n\n• " + aErrors.join("\n• "),
                    { title: "Validation Error" }
                );
                return;
            }

            // 3. Build Submission Payload
            var oODataModel = (this.getOwnerComponent() && this.getOwnerComponent().getModel()) || this.getView().getModel();
            var that = this;

            if (this._oCreateTicketDialog) {
                this._oCreateTicketDialog.setBusy(true);
            }

            /* =========================================================================
             * SUBMIT LOGIC:
             * Inspect OData metadata for TicketCreate entity set and its EntityType.
             * If TicketCreate exists, dynamically map payload properties to the exact
             * property names & casing declared in the backend schema (avoiding Gateway
             * 'Property X is invalid' errors).
             * If no TicketCreate entity set exists, execute the clearly marked TODO stub.
             * ========================================================================= */
            var oTicketMeta = this._findEntitySetAndType("TicketCreate");
            var bHasTicketCreateService = !!(oTicketMeta && oTicketMeta.entitySet);

            var sEntitySetName = bHasTicketCreateService ? oTicketMeta.entitySet.name : "TicketCreate";
            var oEntityType = oTicketMeta ? oTicketMeta.entityType : null;
            var aHeaderProps = (oEntityType && oEntityType.property) ? oEntityType.property : [];
            var aNavProps = (oEntityType && oEntityType.navigationProperty) ? oEntityType.navigationProperty : [];

            // Helper to match property names case-insensitively against schema properties
            function _matchPropName(aProperties, aCandidateNames) {
                if (!aProperties || !aProperties.length) { return null; }
                for (var m = 0; m < aCandidateNames.length; m++) {
                    var sCandidate = aCandidateNames[m].toLowerCase();
                    for (var p = 0; p < aProperties.length; p++) {
                        if (aProperties[p].name.toLowerCase() === sCandidate) {
                            return aProperties[p].name;
                        }
                    }
                }
                return null;
            }

            // Find Item EntityType if navigation property exists
            var oItemEntityType = null;
            var sNavPropName = _matchPropName(aNavProps, ["to_items", "to_ticketitems", "to_itemsset", "to_item", "items"]);
            if (sNavPropName && oTicketMeta && oTicketMeta.schemas) {
                var oNavProp = aNavProps.filter(function (np) { return np.name === sNavPropName; })[0];
                var sTargetRole = oNavProp && (oNavProp.toRole || oNavProp.relationship);
                oTicketMeta.schemas.forEach(function (schema) {
                    (schema.entityType || []).forEach(function (et) {
                        if (sTargetRole && (sTargetRole.indexOf(et.name) !== -1 || et.name.toLowerCase().indexOf("item") !== -1)) {
                            oItemEntityType = et;
                        }
                    });
                });
            }
            var aItemProps = (oItemEntityType && oItemEntityType.property) ? oItemEntityType.property : [];

            // Dynamically resolve header property names from schema
            // Ext. Ticket No goes to Ticketnr — never to TicketKey (backend-generated key)
            var sPropTicketNo = _matchPropName(aHeaderProps, ["ticketnr", "ticket_nr", "ticketno", "ticket_no", "ticketextnumber", "extticket", "extticketno"]);
            // Carrier goes to the Carrier property — never to Vehicleno (OIG_VHLNMR)
            var sPropCarrier = _matchPropName(aHeaderProps, ["carrier", "carrierid", "carrier_id", "tdlnr"]);

            // Dynamically resolve item property names from schema
            // Nomination key goes to Nomtk (OIJ_NOMTK) — never to Nomno (OIJ_NOMNR, nomination number)
            var sItemNomTk = _matchPropName(aItemProps, ["nomtk", "nom_tk", "nominationkey", "nom_key"]);
            var sItemNomItem = _matchPropName(aItemProps, ["nomitem", "nominationitem", "nomdocitem", "nom_item"]);
            var sItemTicketNo = _matchPropName(aItemProps, ["ticketnr", "ticket_nr", "ticketno", "ticketextnumber", "extticket"]);
            var sItemCarrier = _matchPropName(aItemProps, ["carrier", "carrierid", "carrier_id", "tdlnr"]);
            var sItemLoc = _matchPropName(aItemProps, ["locid", "locationid", "locationname", "location"]);
            var sItemMat = _matchPropName(aItemProps, ["schedmat", "material", "ticketmaterial", "product"]);
            var sItemQty = _matchPropName(aItemProps, ["schedqty", "scheduledquantity", "ticketquantity", "quantity", "qty"]);
            var sItemUom = _matchPropName(aItemProps, ["scheduom", "uom", "ticketuom", "unit"]);
            var sItemPostDate = _matchPropName(aItemProps, ["postingdate", "ticketpostingdate", "scheddate"]);
            var sItemStartDate = _matchPropName(aItemProps, ["startdate", "ticketstartdatetime", "ticketdate"]);
            var sItemEndDate = _matchPropName(aItemProps, ["enddate", "ticketenddatetime"]);

            // ── Date Serialization Helper ─────────────────────────────────────────────
            // SAP Gateway rejects raw JS Date objects (/Date(...)/ format) for properties
            // declared as Edm.Date or Edm.String. We inspect the property's Edm type
            // from the live metadata and serialize accordingly.
            //
            //  Edm.DateTime → keep as JS Date (OData v2 model handles /Date(...)/ serialisation)
            //  Edm.Date / Edm.String / anything else → format as 'YYYY-MM-DD'
            function _getEdmType(aProperties, sPropName) {
                if (!aProperties || !sPropName) { return null; }
                for (var pi = 0; pi < aProperties.length; pi++) {
                    if (aProperties[pi].name === sPropName) {
                        return aProperties[pi].type || null;  // e.g. 'Edm.DateTime', 'Edm.Date', 'Edm.String'
                    }
                }
                return null;
            }

            function _formatTicketDate(dVal, sPropName, aProperties) {
                if (!dVal || !(dVal instanceof Date) || isNaN(dVal.getTime())) { return null; }
                var sEdmType = _getEdmType(aProperties, sPropName);
                if (sEdmType && sEdmType.toLowerCase() === "edm.datetime") {
                    // Keep JS Date — OData v2 model serialises to /Date(...)/ which Gateway accepts
                    return dVal;
                }
                // Edm.Date, Edm.String, Edm.DateTimeOffset plain form, or unknown → 'YYYY-MM-DD'
                var y = dVal.getFullYear();
                var mo = String(dVal.getMonth() + 1).padStart(2, "0");
                var d = String(dVal.getDate()).padStart(2, "0");
                return y + "-" + mo + "-" + d;
            }

            // Start/End date are Edm.String(14) timestamps: 'YYYYMMDD' + '000000' (HHmmss)
            function _formatTicketTimestamp(dVal) {
                if (!dVal || !(dVal instanceof Date) || isNaN(dVal.getTime())) { return null; }
                var y = dVal.getFullYear();
                var mo = String(dVal.getMonth() + 1).padStart(2, "0");
                var d = String(dVal.getDate()).padStart(2, "0");
                return y + mo + d + "000000";
            }

            // 3. Build Items Payload
            var aPayloadItems = aItems.map(function (it) {
                var oRowItem = {};
                if (aItemProps.length > 0) {
                    if (sItemNomTk) { oRowItem[sItemNomTk] = it.nomtk; }
                    if (sItemNomItem) { oRowItem[sItemNomItem] = it.nomitem; }
                    if (sItemTicketNo) { oRowItem[sItemTicketNo] = sTicketNo; }
                    if (sItemCarrier && sCarrier) { oRowItem[sItemCarrier] = sCarrier; }
                    if (sItemLoc) { oRowItem[sItemLoc] = (it._raw && it._raw.Locationid) || it.locationName; }
                    if (sItemMat && it.schedmat) { oRowItem[sItemMat] = it.schedmat; }
                    if (sItemQty) { oRowItem[sItemQty] = String(parseFloat(it.schedqty)); }
                    if (sItemUom) { oRowItem[sItemUom] = it.scheduom; }
                    if (sItemPostDate) { oRowItem[sItemPostDate] = _formatTicketDate(it.postingDate, sItemPostDate, aItemProps); }
                    if (sItemStartDate) { oRowItem[sItemStartDate] = _formatTicketTimestamp(it.startDate); }
                    if (sItemEndDate) { oRowItem[sItemEndDate] = _formatTicketTimestamp(it.endDate); }
                } else {
                    // Fallback when no schema metadata is available: posting date as 'YYYY-MM-DD',
                    // start/end as 'YYYYMMDD000000'
                    oRowItem = {
                        nomtk: it.nomtk,
                        nomitem: it.nomitem,
                        ticketnr: sTicketNo,
                        carrier: sCarrier,
                        locid: (it._raw && it._raw.Locationid) || it.locationName,
                        schedmat: it.schedmat,
                        schedqty: String(parseFloat(it.schedqty)),
                        scheduom: it.scheduom,
                        postingdate: _formatTicketDate(it.postingDate, null, []),
                        startdate: _formatTicketTimestamp(it.startDate),
                        enddate: _formatTicketTimestamp(it.endDate)
                    };
                }
                return oRowItem;
            });

            // 4. Build Header Payload
            var oPayload = {};
            if (aHeaderProps.length > 0) {
                if (sPropTicketNo) {
                    oPayload[sPropTicketNo] = sTicketNo;
                }
                if (sPropCarrier && sCarrier) {
                    oPayload[sPropCarrier] = sCarrier;
                }
                if (sNavPropName) {
                    oPayload[sNavPropName] = aPayloadItems;
                }
            } else {
                oPayload = {
                    ticketnr: sTicketNo,
                    carrier: sCarrier,
                    to_items: aPayloadItems
                };
            }

            Log.info("[CreateTicket] bHasTicketCreateService: " + bHasTicketCreateService + ", sEntitySetName: " + sEntitySetName, JSON.stringify(oPayload));
            Log.debug("[CreateTicket] Detected Ticket Metadata:", oTicketMeta);
            Log.debug("[CreateTicket] Payload to send:", oPayload);

            if (bHasTicketCreateService) {
                oODataModel.create("/" + sEntitySetName, oPayload, {
                    success: function (oData) {
                        if (that._oCreateTicketDialog) {
                            that._oCreateTicketDialog.setBusy(false);
                            that._oCreateTicketDialog.close();
                        }
                        MessageToast.show("Ticket " + sTicketNo + " created successfully.");
                        that._afterTicketCreationSuccess(oData, sTicketNo);
                    },
                    error: function (oError) {
                        if (that._oCreateTicketDialog) {
                            that._oCreateTicketDialog.setBusy(false);
                        }
                        var sErrMsg = that._extractODataError(oError);
                        Log.error("[CreateTicket Error]", oError);
                        MessageBox.error("Failed to create ticket:\n" + sErrMsg, {
                            title: "Error"
                        });
                    }
                });
            } else {
                // =====================================================================
                // TODO STUB: Backend Create-Ticket Service Integration
                // The OData service does not yet expose a TicketCreate entity set.
                // Replace this stub with oODataModel.create("/TicketCreate", oPayload, ...)
                // once the backend endpoint is configured.
                // =====================================================================
                Log.info("[CreateTicket TODO Stub] Ticket payload", JSON.stringify(oPayload, null, 2));

                setTimeout(function () {
                    if (that._oCreateTicketDialog) {
                        that._oCreateTicketDialog.setBusy(false);
                        that._oCreateTicketDialog.close();
                    }
                    MessageToast.show("Ticket " + sTicketNo + " created successfully.");
                    that._afterTicketCreationSuccess(null, sTicketNo);
                }, 600);
            }
        },

        _findEntitySetAndType: function (sEntitySetName) {
            var oODataModel = (this.getOwnerComponent() && this.getOwnerComponent().getModel()) || this.getView().getModel();
            var oMetadata = oODataModel && oODataModel.getServiceMetadata && oODataModel.getServiceMetadata();
            if (!oMetadata || !oMetadata.dataServices || !oMetadata.dataServices.schema) {
                return null;
            }

            var oFoundSet = null;
            var oFoundType = null;
            var aSchemas = oMetadata.dataServices.schema;

            for (var i = 0; i < aSchemas.length; i++) {
                var aContainers = aSchemas[i].entityContainer || [];
                for (var c = 0; c < aContainers.length; c++) {
                    var aSets = aContainers[c].entitySet || [];
                    for (var s = 0; s < aSets.length; s++) {
                        if (aSets[s].name.toLowerCase() === sEntitySetName.toLowerCase()) {
                            oFoundSet = aSets[s];
                            break;
                        }
                    }
                    if (oFoundSet) { break; }
                }
                if (oFoundSet) { break; }
            }

            if (!oFoundSet) {
                return null;
            }

            var sTargetType = oFoundSet.entityType || "";
            var sUnqualified = sTargetType.indexOf(".") !== -1
                ? sTargetType.substring(sTargetType.lastIndexOf(".") + 1)
                : sTargetType;

            for (var j = 0; j < aSchemas.length; j++) {
                var aTypes = aSchemas[j].entityType || [];
                for (var t = 0; t < aTypes.length; t++) {
                    if (aTypes[t].name === sUnqualified || aTypes[t].name === sTargetType) {
                        oFoundType = aTypes[t];
                        break;
                    }
                }
                if (oFoundType) { break; }
            }

            return {
                entitySet: oFoundSet,
                entityType: oFoundType,
                schemas: aSchemas
            };
        },

        /**
         * Parses an SAP OData v2 error object returned by oODataModel.create/update/delete
         * and returns a clean, human-readable message string.
         *
         * SAP Gateway error bodies look like:
         *   { error: { message: { value: "..." }, innererror: { errordetails: [...] } } }
         *
         * @param  {object} oError  The error argument from the OData model error callback
         * @returns {string}        Human-readable error message
         */
        _extractODataError: function (oError) {
            if (!oError) {
                return "An unknown error occurred.";
            }

            // 1. Try to parse the response body (JSON)
            var sBody = (oError.responseText) || (oError.response && oError.response.body) || "";
            if (sBody) {
                try {
                    var oBody = JSON.parse(sBody);
                    var oErr = oBody && oBody.error;
                    if (oErr) {
                        // Primary message
                        var sMsg = (oErr.message && oErr.message.value) || "";

                        // Inner error details (SAP Gateway enriches these)
                        var aDetails = (oErr.innererror && oErr.innererror.errordetails) || [];
                        var aDetailMsgs = aDetails
                            .filter(function (d) { return d && d.message; })
                            .map(function (d) { return d.message; });

                        if (aDetailMsgs.length > 0) {
                            sMsg = sMsg
                                ? (sMsg + "\n\n" + aDetailMsgs.join("\n"))
                                : aDetailMsgs.join("\n");
                        }

                        if (sMsg) {
                            return sMsg;
                        }
                    }
                } catch (e) {
                    // Not JSON — fall through to plain-text extraction
                }
            }

            // 2. Plain-text response body
            if (sBody) {
                return sBody;
            }

            // 3. statusText from the HTTP response
            var sStatus = (oError.response && oError.response.statusText) || oError.statusText || "";
            if (sStatus) {
                return sStatus;
            }

            // 4. Message property directly on the error object
            if (oError.message) {
                return oError.message;
            }

            return "An unknown error occurred while communicating with the server.";
        },

        _afterTicketCreationSuccess: function (oData, sTicketNo) {
            // Remember the new ticket so it is sorted to the top of Ticket Details
            this._aLastCreatedTicketKeys = this._aLastCreatedTicketKeys || [];
            var sNewTicketKey = (oData && (oData.ticket_key || oData.TicketKey)) || "";
            if (sTicketNo) {
                this._aLastCreatedTicketKeys.unshift(String(sTicketNo).trim());
            }
            if (sNewTicketKey) {
                this._aLastCreatedTicketKeys.unshift(String(sNewTicketKey).trim());
            }

            // Deselect rows on the nomination table
            var oTable = this.byId("MainPnlFra015--NomPnl2Tbl062") || this.byId("NomPnl2Tbl062");
            if (oTable && typeof oTable.removeSelections === "function") {
                oTable.removeSelections(true);
            }

            // Refresh nomination list
            if (typeof this._applyNominationFilters === "function") {
                this._applyNominationFilters();
            } else if (typeof this.onNominationRefresh === "function") {
                this.onNominationRefresh();
            }

            // Refresh ticket list with the current date range
            if (typeof this._applyTicketFilters === "function") {
                this._applyTicketFilters(this._oNomFilterState.fromDate, this._oNomFilterState.toDate);
            }
        },

        // Builds /TicketCreate(...) path; shows real metadata key names if it fails
        _buildTicketCreatePath: function (oModel, oKey) {
            try {
                return oModel.createKey("/TicketCreate", oKey);
            } catch (e) {
                var oMeta = this._findEntitySetAndType("TicketCreate");
                var aRefs = (oMeta && oMeta.entityType && oMeta.entityType.key && oMeta.entityType.key.propertyRef) || [];
                var aProps = aRefs.map(function (k) { return k.name; });
                Log.error("[TicketCreate] createKey failed", e);
                MessageBox.error("Cannot build TicketCreate key: " + e.message + "\nService key fields: " + (aProps.join(", ") || "unknown (metadata not loaded?)"));
                return null;
            }
        },

        onCancelTicket: function () {
            var that = this;
            var oTable = this.byId("MainPnlFra015--NomPnl3Tbl137") || this.byId("NomPnl3Tbl137");
            var aItems = oTable ? oTable.getSelectedItems() : [];
            if (!aItems.length) {
                MessageToast.show("Select at least one ticket to cancel.");
                return;
            }

            // SmartTable rows are bound to the default OData model
            var aRows = aItems.map(function (oItem) {
                var oCtx = oItem.getBindingContext() || oItem.getBindingContext("TicketDetailsData");
                return oCtx ? oCtx.getObject() : null;
            }).filter(Boolean);
            // Find a property by case-insensitive name part (e.g. "purpose")
            var fnGet = function (r, aNames, sPart) {
                for (var i = 0; i < aNames.length; i++) {
                    if (r[aNames[i]] !== undefined) {
                        return r[aNames[i]];
                    }
                }
                var sFound = Object.keys(r).filter(function (k) { return k.toLowerCase().indexOf(sPart) !== -1; })[0];
                return sFound ? r[sFound] : undefined;
            };
            // De-duplicate: ticket rows are per item, delete key is per ticket
            var mKeys = {};
            aRows.forEach(function (r) {
                var sKey = fnGet(r, ["TicketKey", "ticket_key"], "ticketkey");
                var sVer = fnGet(r, ["TicketVersion", "ticket_version"], "version");
                // Purpose comes from the "Ticket Purpose" column (TicketPurpose) of the selected row
                var sPur = r.TicketPurpose !== undefined ? r.TicketPurpose : fnGet(r, ["ticket_purpose"], "purpose");
                if (sPur === undefined || sPur === null) {
                    sPur = "";
                }
                Log.info("[CancelTicket] key/version/purpose", [sKey, sVer, sPur].join(" | "));
                mKeys[[sKey, sVer, sPur].join("|")] = { ticket_key: sKey, ticket_version: sVer, ticket_purpose: sPur };
            });
            var aKeys = Object.keys(mKeys).map(function (k) { return mKeys[k]; });

            MessageBox.confirm("Cancel " + aKeys.length + " ticket(s)?", {
                title: "Cancel Ticket",
                actions: [MessageBox.Action.YES, MessageBox.Action.NO],
                emphasizedAction: MessageBox.Action.YES,
                onClose: function (sAction) {
                    if (sAction !== MessageBox.Action.YES) {
                        return;
                    }
                    var oModel = that.getOwnerComponent().getModel();
                    var iPending = aKeys.length, aErrors = [];
                    var fnDone = function () {
                        if (--iPending > 0) {
                            return;
                        }
                        that.getView().setBusy(false);
                        if (aErrors.length) {
                            MessageBox.error("Failed to cancel ticket:\n" + aErrors.join("\n"));
                        } else {
                            MessageToast.show("Ticket(s) cancelled.");
                        }
                        if (oTable && oTable.removeSelections) {
                            oTable.removeSelections(true);
                        }
                        // drop cached entities so the deleted ticket is re-read from the backend
                        oModel.resetChanges && oModel.resetChanges();
                        oModel.refresh(true);
                        that._applyTicketFilters(that._oNomFilterState.fromDate, that._oNomFilterState.toDate);
                    };
                    that.getView().setBusy(true);
                    aKeys.forEach(function (oKey) {
                        // DELETE /TicketCreate(ticket_key='..',ticket_version='..',ticket_purpose='..')
                        var sPath = that._buildTicketCreatePath(oModel, oKey);
                        if (!sPath) { that.getView().setBusy(false); return; }
                        Log.info("[CancelTicket] DELETE " + sPath);
                        oModel.remove(sPath, {
                            success: function (oData, oResponse) {
                                Log.info("[CancelTicket] DELETE ok, HTTP " + (oResponse && oResponse.statusCode) + " " + sPath);
                                fnDone();
                            },
                            error: function (oError) {
                                Log.error("[CancelTicket Error]", oError);
                                aErrors.push(oKey.ticket_key + ": " + that._extractODataError(oError));
                                fnDone();
                            }
                        });
                    });
                }
            });
        },

        // Reverse ticket: V2 function import (action) "reverse" on TicketCreate, params ticket_key + ticket_version
        onReverseTicket: function () {
            var that = this;
            var oTable = this.byId("MainPnlFra015--NomPnl3Tbl137") || this.byId("NomPnl3Tbl137");
            var aItems = oTable ? oTable.getSelectedItems() : [];
            if (!aItems.length) {
                MessageToast.show("Select at least one ticket to reverse.");
                return;
            }

            var fnGet = function (r, aNames, sPart) {
                for (var i = 0; i < aNames.length; i++) {
                    if (r[aNames[i]] !== undefined) {
                        return r[aNames[i]];
                    }
                }
                var sFound = Object.keys(r).filter(function (k) { return k.toLowerCase().indexOf(sPart) !== -1; })[0];
                return sFound ? r[sFound] : undefined;
            };
            var mKeys = {};
            aItems.forEach(function (oItem) {
                var oCtx = oItem.getBindingContext() || oItem.getBindingContext("TicketDetailsData");
                var r = oCtx && oCtx.getObject();
                if (!r) {
                    return;
                }
                var sKey = fnGet(r, ["TicketKey", "ticket_key"], "ticketkey");
                var sVer = fnGet(r, ["TicketVersion", "ticket_version"], "version");
                mKeys[sKey + "|" + sVer] = { ticket_key: sKey, ticket_version: sVer };
            });
            var aKeys = Object.keys(mKeys).map(function (k) { return mKeys[k]; });

            MessageBox.confirm("Reverse " + aKeys.length + " ticket(s)?", {
                title: "Reverse Ticket",
                actions: [MessageBox.Action.YES, MessageBox.Action.NO],
                emphasizedAction: MessageBox.Action.YES,
                onClose: function (sAction) {
                    if (sAction !== MessageBox.Action.YES) {
                        return;
                    }
                    var oModel = that.getOwnerComponent().getModel();
                    var iPending = aKeys.length, aErrors = [];
                    var fnDone = function () {
                        if (--iPending > 0) {
                            return;
                        }
                        that.getView().setBusy(false);
                        if (aErrors.length) {
                            MessageBox.error("Failed to reverse ticket:\n" + aErrors.join("\n"));
                        } else {
                            MessageToast.show("Ticket(s) reversed.");
                        }
                        if (oTable && oTable.removeSelections) {
                            oTable.removeSelections(true);
                        }
                        that._applyTicketFilters(that._oNomFilterState.fromDate, that._oNomFilterState.toDate);
                    };
                    that.getView().setBusy(true);
                    aKeys.forEach(function (oKey) {
                        Log.info("[ReverseTicket] POST /reverse " + JSON.stringify(oKey));
                        oModel.callFunction("/reverse", {
                            method: "POST",
                            urlParameters: oKey,
                            success: fnDone,
                            error: function (oError) {
                                Log.error("[ReverseTicket Error]", oError);
                                aErrors.push(oKey.ticket_key + ": " + that._extractODataError(oError));
                                fnDone();
                            }
                        });
                    });
                }
            });
        },

        // Upload ticket is not implemented yet
        // onFeatureInProgress: function () {
        //     MessageBox.information("Development in progress.", {
        //         title: "Coming Soon"
        //     });
        // },


        _navigateToIntent: function (sSemanticObject, sAction, mParams, sAppSpecificRoute) {
            // sap/ushell/Container is only loaded when running inside the FLP
            var Container = sap.ui.require("sap/ushell/Container");
            if (!Container) {
                MessageToast.show(
                    "Navigation service is unavailable. " +
                    "Please run the app inside the SAP Fiori Launchpad."
                );
                return;
            }

            var oTarget = {
                target: {
                    semanticObject: sSemanticObject,
                    action: sAction
                }
            };
            if (mParams) {
                oTarget.params = mParams;
            }
            if (sAppSpecificRoute) {
    oTarget.appSpecificRoute = sAppSpecificRoute;
}
            var oComponent = this.getOwnerComponent();
            var oNavigation;

            Container.getServiceAsync("Navigation")
                .then(function (oService) {
                    oNavigation = oService;
                    return oNavigation.isNavigationSupported([oTarget], oComponent);
                })
                .then(function (aSupported) {
                    if (!aSupported[0] || !aSupported[0].supported) {
                        MessageToast.show(
                            "Navigation to '" + sSemanticObject + "#" + sAction +
                            "' is not supported for your user role."
                        );
                        return null;
                    }
                    // Generate the target intent URL hash
                    return oNavigation.getHref(oTarget, oComponent);
                })
                .then(function (sHash) {
                    if (sHash) {
                        // Combine launchpad base URL with the hash and open in new tab
                        var sFullUrl = window.location.href.split('#')[0] + sHash;
                        window.open(sFullUrl, '_blank');
                    }
                })
                .catch(function (oError) {
                    Log.error("Cross-app navigation failed", oError);
                    MessageToast.show("Could not verify navigation intent. Please try again.");
                });
        },

        // ── Full Screen Layout Helpers ─────────────────────────────────────────────
        onFullScreenToggle: function (oEvent) {
            LayoutHelper.toggleFullScreen(oEvent);
        },

        _toggleGenericTableFullScreen: function (oEvent, mConfig) {
            var oViewModel = this.getView().getModel("view");
            if (!oViewModel) {
                oViewModel = new JSONModel({});
                this.getView().setModel(oViewModel, "view");
            }
            var bFullScreen = !oViewModel.getProperty(mConfig.flag);
            oViewModel.setProperty(mConfig.flag, bFullScreen);

            var oBtn = oEvent && typeof oEvent.getSource === "function" ? oEvent.getSource() : null;
            var sPrefix = oBtn ? oBtn.getId().split("--")[0] + "--" : "";

            // 1. Resolve target Panel
            var oPanel = this.byId(sPrefix + mConfig.panelId) || this.byId(mConfig.panelId);
            if (!oPanel && oBtn) {
                var oCurr = oBtn;
                while (oCurr && typeof oCurr.getParent === "function") {
                    oCurr = oCurr.getParent();
                    if (oCurr && oCurr.isA && oCurr.isA("sap.m.Panel")) {
                        oPanel = oCurr;
                        break;
                    }
                }
            }

            // 2. Resolve ScrollContainer
            var oScrollContainer = this.byId(sPrefix + mConfig.scrollContainerId) || this.byId(mConfig.scrollContainerId);

            // 3. Resolve Sibling Panels to hide/show
            var aSiblingPanels = [];
            if (mConfig.siblingPanelIds && Array.isArray(mConfig.siblingPanelIds)) {
                mConfig.siblingPanelIds.forEach(function (sId) {
                    var oSib = this.byId(sPrefix + sId) || this.byId(sId);
                    if (oSib) {
                        aSiblingPanels.push(oSib);
                    }
                }.bind(this));
            }

            // 4. Apply / Remove Full Screen styling and visibility
            if (bFullScreen) {
                if (oPanel) {
                    oPanel.addStyleClass("dealsTableFullScreen");
                }
                if (oScrollContainer && typeof oScrollContainer.setHeight === "function") {
                    oScrollContainer.setHeight("100%");
                }
                aSiblingPanels.forEach(function (oSib) {
                    if (oSib && typeof oSib.setVisible === "function") {
                        oSib.setVisible(false);
                    }
                });
                document.body.classList.add("fullScreenLock");
                if (oBtn && typeof oBtn.setIcon === "function") {
                    oBtn.setIcon("sap-icon://exit-full-screen");
                    oBtn.setTooltip("Exit Full Screen");
                }
            } else {
                if (oPanel) {
                    oPanel.removeStyleClass("dealsTableFullScreen");
                }
                if (oScrollContainer && typeof oScrollContainer.setHeight === "function") {
                    oScrollContainer.setHeight("280px");
                }
                aSiblingPanels.forEach(function (oSib) {
                    if (oSib && typeof oSib.setVisible === "function") {
                        oSib.setVisible(true);
                    }
                });
                document.body.classList.remove("fullScreenLock");
                if (oBtn && typeof oBtn.setIcon === "function") {
                    oBtn.setIcon("sap-icon://full-screen");
                    oBtn.setTooltip("Full Screen");
                }
            }
        },



        // copy deal rows //


onCopyRows: function () {

    var oTable = this.byId("MainPnlFra011--DlPnl2Tbl051") ||
                 this.byId("DlPnl2Tbl051");

    if (!oTable) {
        MessageToast.show("Deal Details table not found.");
        return;
    }

    var aSelectedItems = oTable.getSelectedItems();

    if (!aSelectedItems.length) {
        MessageToast.show("Please select at least one row.");
        return;
    }

    var aHeaders = oTable.getColumns().map(function (oColumn) {
        var oHeader = oColumn.getHeader();
        return oHeader && oHeader.getText ? oHeader.getText() : "";
    });

    var aRows = aSelectedItems.map(function (oItem) {
        return oItem.getCells().map(function (oCell) {

            if (oCell.getText) {
                return oCell.getText();
            }

            if (oCell.getValue) {
                return oCell.getValue();
            }

            if (oCell.getNumber) {
                return oCell.getNumber();
            }

            return "";

        }).join("\t");
    });

    var sText = [aHeaders.join("\t")]
        .concat(aRows)
        .join("\n");

    if (navigator.clipboard && navigator.clipboard.writeText) {

        navigator.clipboard.writeText(sText)
            .then(function () {
                MessageToast.show("Selected rows copied successfully.");
            })
            .catch(function () {
                MessageToast.show("Unable to copy selected rows.");
            });

    } else {
        MessageToast.show("Clipboard access is unavailable.");
    }
},


// Table Setting

onTableSettings: function () {

    var oTable = this.byId("MainPnlFra011--DlPnl2Tbl051") ||
                 this.byId("DlPnl2Tbl051");

    if (!oTable) {
        MessageToast.show("Deal Details table not found.");
        return;
    }

    var aColumns = oTable.getColumns();

    var oVBox = new sap.m.VBox({
        items: aColumns.map(function (oColumn, iIndex) {

            var oHeader = oColumn.getHeader();

            var sTitle = oHeader && oHeader.getText
                ? oHeader.getText()
                : "Column " + (iIndex + 1);

            return new sap.m.CheckBox({
                text: sTitle,
                selected: oColumn.getVisible(),

                select: function (oEvent) {
                    oColumn.setVisible(
                        oEvent.getParameter("selected")
                    );
                }
            });
        })
    });

    var oDialog = new sap.m.Dialog({
        title: "Table Settings",
        contentWidth: "350px",
        content: [oVBox],

        beginButton: new sap.m.Button({
            text: "Close",
            press: function () {
                oDialog.close();
            }
        }),

        afterClose: function () {
            oDialog.destroy();
        }
    });

    oDialog.open();
},

// export deal data


onExportExcel: function () {

    var oTable = this.byId("MainPnlFra011--DlPnl2Tbl051") ||
                 this.byId("DlPnl2Tbl051");

    if (!oTable) {
        MessageToast.show("Deal Details table not found.");
        return;
    }

    var oModel = this.getView().getModel("DealDetailData");

    var aData = oModel
        ? oModel.getProperty("/DealDetailSet") || []
        : [];

    if (!aData.length) {
        MessageToast.show("No data available to export.");
        return;
    }

    var aColumns = oTable.getColumns().filter(function (oColumn) {
        return oColumn.getVisible();
    });

    var aHeaders = aColumns.map(function (oColumn) {
        var oHeader = oColumn.getHeader();
        return oHeader && oHeader.getText ? oHeader.getText() : "";
    });

    var aFields = aColumns.map(function (oColumn) {

        var aItems = oTable.getItems();
        var oCell = aItems.length
            ? aItems[0].getCells()[oTable.indexOfColumn(oColumn)]
            : null;

        if (!oCell || !oCell.getBindingInfo) {
            return null;
        }

        var oBindingInfo = oCell.getBindingInfo("text") ||
                           oCell.getBindingInfo("title") ||
                           oCell.getBindingInfo("value");

        return oBindingInfo && oBindingInfo.parts &&
               oBindingInfo.parts.length
            ? oBindingInfo.parts[0].path
            : null;
    });

    var aCSVRows = [aHeaders];

    aData.forEach(function (oItem) {

        var aValues = aFields.map(function (sField) {
            return sField && oItem[sField] != null
                ? oItem[sField]
                : "";
        });

        aCSVRows.push(aValues);
    });

    var sCSV = aCSVRows.map(function (aRow) {

        return aRow.map(function (sValue) {
            return '"' + String(sValue).replace(/"/g, '""') + '"';
        }).join(",");

    }).join("\r\n");

    var oBlob = new Blob(
        ["\uFEFF" + sCSV],
        { type: "text/csv;charset=utf-8;" }
    );

    var sURL = URL.createObjectURL(oBlob);

    var oLink = document.createElement("a");
    oLink.href = sURL;
    oLink.download = "Deal_Details.csv";

    document.body.appendChild(oLink);
    oLink.click();

    document.body.removeChild(oLink);
    URL.revokeObjectURL(sURL);

    MessageToast.show("Export completed successfully.");
},


        onDealToggleFullScreen: function (oEvent) {
            this._toggleGenericTableFullScreen(oEvent, {
                flag: "/isTableFullScreen",
                panelId: "DlPnl2Pnl034",
                scrollContainerId: "DlPnl2Scr050",
                siblingPanelIds: ["DlPnl1Pnl001", "_IDGenPanel"]
            });
        },

        onMonthTableToggleFullScreen: function (oEvent) {
            this._toggleGenericTableFullScreen(oEvent, {
                flag: "/isMonthTableFullScreen",
                panelId: "monthPanel",
                scrollContainerId: "monthScr",
                siblingPanelIds: ["_IDGenPanel1", "sumPanel", "uomPanel", "planPanel", "matchPanel"]
            });
        },

        onNominationTableToggleFullScreen: function (oEvent) {
            this._toggleGenericTableFullScreen(oEvent, {
                flag: "/isNomDetailsFullScreen",
                panelId: "NomPnl2Pnl045",
                scrollContainerId: "NomPnl2Scr061",
                siblingPanelIds: ["NomPnl1Pnl001", "NomPnl3Pnl120", "NomPnl4Pnl185"]
            });
        },

        onTicketTableToggleFullScreen: function (oEvent) {
            this._toggleGenericTableFullScreen(oEvent, {
                flag: "/isTicketDetailsFullScreen",
                panelId: "NomPnl3Pnl120",
                scrollContainerId: "NomPnl3Scr136",
                siblingPanelIds: ["NomPnl1Pnl001", "NomPnl2Pnl045", "NomPnl4Pnl185"]
            });
        },

        onMatchTableToggleFullScreen: function (oEvent) {
            this._toggleGenericTableFullScreen(oEvent, {
                flag: "/isMatchTableFullScreen",
                panelId: "matchPanel",
                scrollContainerId: "scmd",
                siblingPanelIds: ["_IDGenPanel1", "sumPanel", "uomPanel", "planPanel", "monthPanel"]
            });
        }
        
    });
});