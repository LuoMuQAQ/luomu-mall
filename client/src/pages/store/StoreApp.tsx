import { Link, Navigate, Outlet, Route, Routes } from "react-router";
import { AccountPage } from "./AccountPage";
import { LoginPage, RegisterPage } from "./AuthPages";
import { CartPage } from "./CartPage";
import { CheckoutPage } from "./CheckoutPage";
import { HomePage } from "./HomePage";
import { OrderDetailPage } from "./OrderDetailPage";
import { OrdersPage } from "./OrdersPage";
import { ProductDetailPage } from "./ProductDetailPage";
import { ProductsPage } from "./ProductsPage";
import { StoreProvider, useStore } from "./StoreContext";
import { StoreLayout } from "./StoreLayout";
import { Empty, ResourceState } from "./StoreUI";
import "../../styles/store.css";

function RequireSession() {
  const { user, loading, sessionError, refreshUser, loginHref } = useStore();
  if (loading || sessionError) return <div className="store-container store-page"><ResourceState loading={loading} error={sessionError} retry={() => void refreshUser()} /></div>;
  return user ? <Outlet /> : <Navigate to={loginHref} replace />;
}

function NotFound() {
  return <div className="store-container store-page"><Empty title="页面未找到"><p>链接可能已更改，试试从首页或商品列表继续浏览。</p>
    <div className="store-actions"><Link className="store-button primary" to="/">返回首页</Link><Link className="store-button" to="/products">逛全部商品</Link></div>
  </Empty></div>;
}

export default function StoreApp() {
  return <StoreProvider><Routes><Route element={<StoreLayout />}>
    <Route index element={<HomePage />} />
    <Route path="products" element={<ProductsPage />} />
    <Route path="products/:id" element={<ProductDetailPage />} />
    <Route path="cart" element={<CartPage />} />
    <Route path="login" element={<LoginPage />} />
    <Route path="register" element={<RegisterPage />} />
    <Route element={<RequireSession />}>
      <Route path="checkout" element={<CheckoutPage />} />
      <Route path="orders" element={<OrdersPage />} />
      <Route path="orders/:orderNo" element={<OrderDetailPage />} />
      <Route path="account" element={<AccountPage />} />
    </Route>
    <Route path="*" element={<NotFound />} />
  </Route></Routes></StoreProvider>;
}
