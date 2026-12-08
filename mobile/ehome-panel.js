class EHomePanel extends HTMLElement {
  connectedCallback() {
    if (!this.frame) {
      this.frame=document.createElement("iframe");
      this.frame.src="/local/ehome/index.html?history=shared";
      this.frame.title="eHome";
      this.frame.style.cssText="border:0;width:100%;height:100%";
      this.style.cssText="display:block;height:100%";
      this.append(this.frame);
    }
    window.addEventListener("message",this.onMessage);
  }
  disconnectedCallback() {window.removeEventListener("message",this.onMessage);}
  onMessage = async event => {
    const data=event.data;
    if (event.origin!==location.origin || event.source!==this.frame.contentWindow ||
        data?.type!=="ehome-history" || !/^\d{4}-\d{2}-\d{2}$/.test(data.day)) return;
    try {
      const report=await this.hass.callApi("GET","ehome/history/"+data.day);
      event.source.postMessage({id:data.id,report},event.origin);
    } catch {
      event.source.postMessage({id:data.id,error:"Household history unavailable"},event.origin);
    }
  };
}
customElements.define("ehome-panel",EHomePanel);
