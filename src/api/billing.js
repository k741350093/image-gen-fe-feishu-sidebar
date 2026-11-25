import request from "@/utils/request";

export function getPlans() {
  return request({
    url: "/plans",
    method: "get",
  });
}

export function getOrder(orderNo) {
  return request({
    url: `/orders/${orderNo}`,
    method: "get",
  });
}

export function createOrder(planId) {
  return request({
    url: "/orders",
    method: "post",
    data: { planId },
  });
}

export function payOrder(orderNo) {
  return request({
    url: `/orders/${orderNo}/pay`,
    method: "post",
    data: {},
    timeout: 30000,
  });
}

export function cancelOrder(orderNo) {
  return request({
    url: `/orders/${orderNo}/cancel`,
    method: "post",
    data: {},
    timeout: 30000,
  });
}
