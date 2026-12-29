/** 현장 매칭 관리자 화면 공통 틀 — 사이트 색이 바뀌어도 관리자 화면은 예전 색을 쓴다 (app/globals.css .admin-colors) */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="admin-colors contents">{children}</div>;
}
