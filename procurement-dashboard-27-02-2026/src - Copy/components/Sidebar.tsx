// // // // // src/components/Sidebar.tsx
// // // // import {
// // // //   LayoutDashboard,
// // // //   ShoppingCart,
// // // //   Package,
// // // //   AlertTriangle,
// // // //   TrendingUp,
// // // //   MessageSquare,
// // // // } from "lucide-react";

// // // // const menu = [
// // // //   { key: "summary", label: "Dashboard", icon: LayoutDashboard },
// // // //   { key: "detail", label: "Procurement Detail", icon: ShoppingCart },
// // // //   { key: "stockDetail", label: "Stock Detail", icon: Package },
// // // //   { key: "discrepancies", label: "Discrepancies", icon: AlertTriangle },
// // // //   { key: "forecasts", label: "Forecasts", icon: TrendingUp },
// // // //   { key: "chat", label: "Chat (Agent)", icon: MessageSquare },
// // // // ];

// // // // export default function Sidebar() {
// // // //   return (
// // // //     <aside className="w-64 min-h-screen bg-white border-r px-5 py-6">
// // // //       {/* Logo / Title */}
// // // //       <div className="mb-10">
// // // //         <h1 className="text-lg font-semibold text-gray-900">
// // // //           Procurement
// // // //         </h1>
// // // //         <p className="text-xs text-gray-500">
// // // //           Analytics Dashboard
// // // //         </p>
// // // //       </div>

// // // //       {/* Navigation */}
// // // //       <nav className="space-y-1">
// // // //         {menu.map(({ key, label, icon: Icon }) => (
// // // //           <div
// // // //             key={key}
// // // //             className="flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-gray-700 cursor-pointer hover:bg-gray-100"
// // // //           >
// // // //             <Icon size={18} className="text-gray-500" />
// // // //             {label}
// // // //           </div>
// // // //         ))}
// // // //       </nav>
// // // //     </aside>
// // // //   );
// // // // }
// // // //
// // // // src/components/Sidebar.tsx
// // // import {
// // //   LayoutDashboard,
// // //   Package,
// // //   AlertTriangle,
// // //   TrendingUp,
// // //   ShoppingCart,
// // //   ClipboardList,
// // //   MessageSquare,
// // // } from "lucide-react";

// // // type SidebarProps = {
// // //   activeTab: string;
// // //   setActiveTab: (tab: string) => void;
// // // };

// // // const menu = [
// // //   { key: "summary", label: "Summary", icon: LayoutDashboard },
// // //   { key: "stockDetail", label: "Stock Detail", icon: Package },
// // //   { key: "discrepancies", label: "Discrepancies", icon: AlertTriangle },
// // //   { key: "forecasts", label: "Forecasts", icon: TrendingUp },
// // //   { key: "procurementDetail", label: "Procurement Detail", icon: ShoppingCart },
// // //   { key: "procurement", label: "Procurement", icon: ClipboardList },
// // //   { key: "chat", label: "Chat (Agent)", icon: MessageSquare },
// // // ];

// // // export default function Sidebar({ activeTab, setActiveTab }: SidebarProps) {
// // //   return (
// // //     <aside className="w-64 min-h-screen bg-white border-r px-5 py-6">
// // //       <div className="mb-10">
// // //         <h1 className="text-lg font-semibold text-gray-900">Procurement</h1>
// // //         <p className="text-xs text-gray-500">Analytics Dashboard</p>
// // //       </div>

// // //       <nav className="space-y-1">
// // //         {menu.map(({ key, label, icon: Icon }) => {
// // //           const isActive = activeTab === key;

// // //           return (
// // //             <button
// // //               key={key}
// // //               onClick={() => setActiveTab(key)}
// // //               className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm ${
// // //                 isActive
// // //                   ? "bg-blue-50 text-blue-600 font-medium"
// // //                   : "text-gray-700 hover:bg-gray-100"
// // //               }`}
// // //             >
// // //               <Icon
// // //                 size={18}
// // //                 className={isActive ? "text-blue-600" : "text-gray-500"}
// // //               />
// // //               {label}
// // //             </button>
// // //           );
// // //         })}
// // //       </nav>
// // //     </aside>
// // //   );
// // // }
// // ////////////
// // // // src/components/Sidebar.tsx
// // // import {
// // //   LayoutDashboard,
// // //   Package,
// // //   AlertTriangle,
// // //   TrendingUp,
// // //   ShoppingCart,
// // //   ClipboardList,
// // //   MessageSquare,
// // // } from "lucide-react";

// // // type TabKey =
// // //   | "summary"
// // //   | "stockDetail"
// // //   | "discrepancies"
// // //   | "forecasts"
// // //   | "procurementDetail"
// // //   | "procurement"
// // //   | "chat";

// // // type SidebarProps = {
// // //   activeTab: TabKey;
// // //   setActiveTab: (tab: TabKey) => void;
// // // };

// // // const menu: {
// // //   key: TabKey;
// // //   label: string;
// // //   icon: React.ElementType;
// // // }[] = [
// // //   { key: "summary", label: "Summary", icon: LayoutDashboard },
// // //   { key: "stockDetail", label: "Stock Detail", icon: Package },
// // //   { key: "discrepancies", label: "Discrepancies", icon: AlertTriangle },
// // //   { key: "forecasts", label: "Forecasts", icon: TrendingUp },
// // //   { key: "procurementDetail", label: "Procurement Detail", icon: ShoppingCart },
// // //   { key: "procurement", label: "Procurement", icon: ClipboardList },
// // //   { key: "chat", label: "Chat (Agent)", icon: MessageSquare },
// // // ];

// // // export default function Sidebar({ activeTab, setActiveTab }: SidebarProps) {
// // //   return (
// // //     <aside className="w-64 min-h-screen bg-white border-r px-5 py-6">
// // //       <div className="mb-10">
// // //         <h1 className="text-lg font-semibold text-gray-900">Procurement</h1>
// // //         <p className="text-xs text-gray-500">Analytics Dashboard</p>
// // //       </div>

// // //       <nav className="space-y-1">
// // //         {menu.map(({ key, label, icon: Icon }) => {
// // //           const isActive = activeTab === key;

// // //           return (
// // //             <button
// // //               key={key}
// // //               onClick={() => setActiveTab(key)}
// // //               className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm ${
// // //                 isActive
// // //                   ? "bg-blue-50 text-blue-600 font-medium"
// // //                   : "text-gray-700 hover:bg-gray-100"
// // //               }`}
// // //             >
// // //               <Icon
// // //                 size={18}
// // //                 className={isActive ? "text-blue-600" : "text-gray-500"}
// // //               />
// // //               {label}
// // //             </button>
// // //           );
// // //         })}
// // //       </nav>
// // //     </aside>
// // //   );
// // // }
// // // src/components/Sidebar.tsx
// // import {
// //   LayoutDashboard,
// //   Package,
// //   AlertTriangle,
// //   TrendingUp,
// //   ShoppingCart,
// //   ClipboardList,
// //   MessageSquare,
// // } from "lucide-react";

// // export type TabKey =
// //   | "summary"
// //   | "stockDetail"
// //   | "discrepancies"
// //   | "forecasts"
// //   | "procurementDetail"
// //   | "procurement"
// //   | "chat";

// // type SidebarProps = {
// //   activeTab: TabKey;
// //   setActiveTab: React.Dispatch<React.SetStateAction<TabKey>>;
// // };


// // const menu: {
// //   key: TabKey;
// //   label: string;
// //   icon: React.ElementType;
// // }[] = [
// //   { key: "summary", label: "Summary", icon: LayoutDashboard },
// //   { key: "stockDetail", label: "Stock Detail", icon: Package },
// //   { key: "discrepancies", label: "Discrepancies", icon: AlertTriangle },
// //   { key: "forecasts", label: "Forecasts", icon: TrendingUp },
// //   { key: "procurementDetail", label: "Procurement Detail", icon: ShoppingCart },
// //   { key: "procurement", label: "Procurement", icon: ClipboardList },
// //   { key: "chat", label: "Chat (Agent)", icon: MessageSquare },
// // ];

// // export default function Sidebar({ activeTab, setActiveTab }: SidebarProps) {
// //   return (
// //     <aside className="w-64 min-h-screen bg-white border-r px-5 py-6">
// //       <div className="mb-10">
// //         <h1 className="text-lg font-semibold text-gray-900">Procurement</h1>
// //         <p className="text-xs text-gray-500">Analytics Dashboard</p>
// //       </div>

// //       <nav className="space-y-1">
// //         {menu.map(({ key, label, icon: Icon }) => {
// //           const isActive = activeTab === key;

// //           return (
// //             <button
// //               key={key}
// //               onClick={() => setActiveTab(key)}
// //               className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm ${
// //                 isActive
// //                   ? "bg-blue-50 text-blue-600 font-medium"
// //                   : "text-gray-700 hover:bg-gray-100"
// //               }`}
// //             >
// //               <Icon
// //                 size={18}
// //                 className={isActive ? "text-blue-600" : "text-gray-500"}
// //               />
// //               {label}
// //             </button>
// //           );
// //         })}
// //       </nav>
// //     </aside>
// //   );
// // }
// "use client";

// /* ✅ EXPORT THIS */
// export type TabKey =
//   | "summary"
//   | "stockDetail"
//   | "discrepancies"
//   | "forecasts"
//   | "detail"
//   | "Procurement"
//   | "chat";

// type Props = {
//   activeTab: TabKey;
//   setActiveTab: (t: TabKey) => void;
// };

// export default function Sidebar({ activeTab, setActiveTab }: Props) {
//   const items: { key: TabKey; label: string }[] = [
//     { key: "summary", label: "Summary" },
//     { key: "stockDetail", label: "Stock Detail" },
//     { key: "discrepancies", label: "Discrepancies" },
//     { key: "forecasts", label: "Forecasts" },
//     { key: "detail", label: "Procurement Detail" },
//     { key: "Procurement", label: "Procurement" },
//     { key: "chat", label: "Chat (Agent)" },
//   ];

//   return (
//     <div className="h-full p-4">
//       <h2 className="text-lg font-bold mb-6">Procurement</h2>

//       <nav className="space-y-1">
//         {items.map((i) => (
//           <button
//             key={i.key}
//             onClick={() => setActiveTab(i.key)}
//             className={`w-full text-left px-4 py-2 rounded-lg text-sm transition ${
//               activeTab === i.key
//                 ? "bg-blue-50 text-blue-600 font-semibold"
//                 : "text-gray-700 hover:bg-gray-100"
//             }`}
//           >
//             {i.label}
//           </button>
//         ))}
//       </nav>
//     </div>
//   );
// }
"use client";

import {
  LayoutDashboard,
  Package,
  AlertTriangle,
  TrendingUp,
  ShoppingCart,
  ClipboardList,
  MessageSquare,
} from "lucide-react";

/* ✅ EXPORT THIS */
export type TabKey =
  | "summary"
  | "stockDetail"
  | "discrepancies"
  | "forecasts"
  | "detail"
  | "Procurement"
  | "chat";

type Props = {
  activeTab: TabKey;
  setActiveTab: (t: TabKey) => void;
};

export default function Sidebar({ activeTab, setActiveTab }: Props) {
  const items: { key: TabKey; label: string; icon: React.ElementType }[] = [
    { key: "summary", label: "Summary", icon: LayoutDashboard },
    { key: "stockDetail", label: "Stock Detail", icon: Package },
    { key: "discrepancies", label: "Discrepancies", icon: AlertTriangle },
    { key: "forecasts", label: "Forecasts", icon: TrendingUp },
    { key: "detail", label: "Procurement Detail", icon: ShoppingCart },
    { key: "Procurement", label: "Procurement", icon: ClipboardList },
    { key: "chat", label: "Chat (Agent)", icon: MessageSquare },
  ];

  return (
    <div className="h-full flex flex-col bg-gradient-to-b from-white to-gray-50">
      {/* Header */}
      <div className="p-6 border-b border-gray-200">
        <h2 className="text-xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent mb-1">
          Procurement Automation 
        </h2>
        <p className="text-xs text-gray-500 font-medium">Agentic AI Dashboard</p>
      </div>

      {/* Navigation */}
      <nav className="flex-1 p-4 space-y-2">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.key;
          return (
            <button
              key={item.key}
              onClick={() => setActiveTab(item.key)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all duration-200 ${
                isActive
                  ? "bg-gradient-to-r from-blue-500 to-indigo-500 text-white shadow-lg shadow-blue-500/30 transform scale-[1.02]"
                  : "text-gray-700 hover:bg-gray-100 hover:text-gray-900"
              }`}
            >
              <Icon
                size={20}
                className={isActive ? "text-white" : "text-gray-500"}
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="p-4 border-t border-gray-200 overflow-hidden">
        <p className="text-base font-medium text-gray-600 text-center sidebar-footer-slide">
          Powered by Innodatatics
        </p>
      </div>
    </div>
  );
}
