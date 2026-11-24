# Deals Overview – Material Group → Commodity filter

Service: `/sap/opu/odata/GLQ/CM_API_LOGISTIC/` (OData V2, client 100). Tested in SAP Gateway Client (`/IWFND/GW_CLIENT`).

## 1. MaterialGroup entity set

| Item | Value |
|---|---|
| Method | GET |
| Request URI | `/sap/opu/odata/GLQ/CM_API_LOGISTIC/MaterialGroup?$format=json` |
| Status | 200 OK, processing time 287 ms |
| Entity type | `cds_xglqxcm_api_logisticsdashboard.MaterialGroupType` |
| Properties | `MaterialGroup`, `Language`, `MaterialGroupName`, `MaterialGroupText` |
| Sample row | `MaterialGroup: "01"`, `Language: "ZH"`, `MaterialGroupName: "物料组1"`, `MaterialGroupText: ""` |

Used by: `_loadMaterialGroups` (View1.controller.js), called once in `onInit`.
The app reads it as `/MaterialGroup?$filter=Language eq 'E'` (English). It follows `__next`/`$skiptoken` until every page is loaded, then keeps one row per `MaterialGroup`. It shows `MaterialGroupText`, or `MaterialGroupName` when the text is empty, with the key as secondary text. The model's size limit is raised to 10000, so the list isn't cut at the default 100 entries.
Bound to `MaterialGroupData>/MaterialGroupSet` → `_IDGenMultiComboBox` in `DealsOverview.fragment.xml`.

## 2. MaterialDesc entity set (Commodity filter)

| Item | Value |
|---|---|
| Method | GET |
| Request URI (tested) | `/sap/opu/odata/GLQ/CM_API_LOGISTIC/MaterialDesc?$format=json` |
| Status | 200 OK, processing time 273 ms |
| Entity type | `cds_xglqxcm_api_logisticsdashboard.MaterialDescType` |
| Properties | `Material`, `MaterialGroup`, `MaterialName` |
| Sample row | `Material: "26"`, `MaterialGroup: "01"`, `MaterialName: "Pump PX12"` |

The app's request: `/MaterialDesc?$filter=MaterialGroup eq '01' or MaterialGroup eq '02'` (one condition per selected group). It reads every page.
Used by: `_loadMaterialDescForGroups` → `MaterialDescData>/MaterialDescSet` → Commodity `DlPnl1Cbo011` (key `Material`, text `MaterialName`).
The Commodity box is disabled and empty until at least one Material Group is selected. If the group selection changes, any selected commodities outside the new groups are deselected.
Deal rows are matched on `Material` **or** `Commodity` against the selected keys (`_dealMatchesCommodity`).

## 3. UniqDealCmdty entity set (parameterized, no longer used by Deals Overview)

| Item | Value |
|---|---|
| Method | GET |
| Request URI | `/sap/opu/odata/GLQ/CM_API_LOGISTIC/UniqDealCmdty(p_FromDate=datetime'2026-07-01T00:00:00',p_ToDate=datetime'2026-11-01T00:00:00')/Set?$format=json` |
| Status | 200 OK, processing time 353 ms |
| Entity type | `cds_xglqxcm_api_logisticsdashboard.UniqDealCmdtyType` |
| Properties | `p_FromDate`, `p_ToDate`, `Commodity`, `CommodityDesc`, `Material` (+ nav `Parameters`) |
| Sample row | `Commodity: ""`, `CommodityDesc: ""`, `Material: "YMATR"` |

Deals Overview no longer uses this set: its Commodity filter is MaterialDesc (section 2). The read is still issued in `_applyDealsFilters` only because it fills `UniqDealCmdtyData>/UniqDealCmdtySet`, which the Logistics Planning Material filter (`commBox`) binds to. That tab is unchanged.
