module.exports = ({config}) => process.env.EHOME_HA_PANEL === "1"
  ? {...config, experiments:{...config.experiments, baseUrl:"/local/ehome"}}
  : config;
